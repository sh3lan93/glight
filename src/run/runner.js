'use strict';

// The in-process scenario runner behind `glight run`: an in-process port of
// the real-device harness's executor, which was retired in replay R7 (#283) —
// the harness now calls `glight run` instead. It
// drives one held-open DeviceBridge and records through one ResultStore. It
// never spawns a process, never emits an envelope and never finalizes or
// decides the run's status: the CLI's finalizeRun does that, shared with
// `glight result finalize`.
//
// Everything with a side effect is injected (bridge, store, clock, trace), which is what lets tests/unit/run drive it on a fake bridge and a
// fake clock.

const { runStep } = require('./tree');
const { createRunState } = require('./state');
const { handlerFor } = require('./actions');
const { preconditionHandlerFor } = require('./actions/preconditions');
const { runAssertion } = require('./assertions');
const { NO_TRACE } = require('./trace');
const { makePollUntil } = require('./poll');
const { readRetryScope } = require('./read-retries');
const { blockTypes } = require('../scenario/variables');
const { isTimeoutError } = require('../device/device-call');
const {
  stepEvidenceOf, failureEntry, evidenceLimitMs, readAfterStop, readCrashBaseline, rootFacts, storeEvidence,
} = require('./evidence');

// Best-effort: a store that cannot take this write must not replace the
// error that is about to propagate.
function recordAbort(store, step, err) {
  if (!step) return;
  try {
    store.addStep({ step_id: step.id, status: 'error', error_message: `glight run aborted: ${err && err.message}` });
  } catch {
    // The original error is the one worth reporting.
  }
}

// The crash list at the start of the run (#618), kept by the store for the
// comparison after a failure. Evidence only: a read or a write that fails
// leaves the run as it would be without it. Returns the list, or null.
async function startCrashBaseline({ bridge, store, limitMs }) {
  try {
    const baseline = await readCrashBaseline({ bridge, limitMs });
    if (!Array.isArray(baseline)) return null;
    store.setCrashBaseline(baseline);
    return baseline;
  } catch {
    return null;
  }
}

// The evidence entry input of a failed top-level step: what runOne noted
// against its error (src/run/step.js), which names the step that actually
// failed (an inner step of a call or of sub_steps), else the step itself
// with nothing read.
function stepEvidence(step, error) {
  const note = stepEvidenceOf(error);
  return {
    step_id: note && note.step_id ? note.step_id : step.id,
    assertion_id: null,
    by: 'glight',
    timed_out: isTimeoutError(error),
    target: note ? note.target : step.target ?? null,
    pattern: note ? note.pattern : step.target_pattern ?? null,
    elements: note ? note.elements : null,
    screenSize: note ? note.screenSize : null,
  };
}

// Record the facts of a run that failed (#618): the reads after the stop
// (none after an engine timeout: the device is not answering), then one
// entry per failure, each classified against the screen size it read or,
// when it read none, the one read after the stop, and each matched crash
// report with an id added to `crashes`. The stopping failure's element list
// is read after the stop only when it read none. Best-effort: nothing here
// may throw out of the run or change what it recorded.
async function recordEvidence({ failures, bridge, store, evaluator, scenario, platform, baseline, limitMs }) {
  try {
    const inputs = failures.map((f) => f.evidence).filter(Boolean);
    if (inputs.length === 0) return;
    const last = failures[failures.length - 1];
    const stopping = last.evidence;
    const appId = scenario.app_package || null;
    // Only a step that stopped the run with no list read has one read for it:
    // an assertion's type decides what it reads (a screenshot_match reads no
    // elements, and none is read for it).
    const needElements = !!stopping && stopping.assertion_id === null && !Array.isArray(stopping.elements);
    const read = isTimeoutError(last.error)
      ? null
      : await readAfterStop({ bridge, platform, appId, start: baseline, needElements, limitMs });
    const root = rootFacts(read, scenario.app_package);
    const entries = inputs.map((input) => {
      const elements = input === stopping && needElements && read ? read.elements : input.elements;
      return failureEntry({ ...input, elements, screenSize: input.screenSize || root.screen }, evaluator);
    });
    storeEvidence({ store, root, entries, matched: read ? read.matched : [] });
  } catch {
    // Evidence must never turn a failure into another.
  }
}

async function runScenario({
  scenario, bridge, store, evaluator, catalog, projectRoot, runId, clock,
  trace = NO_TRACE, settings, updateReferences = false,
  env = process.env, secrets = new Set(), platform = null,
}) {
  // Every failure this run records, in order: the line that says so, the
  // error behind it when there was one (an assertion that decided `failed`
  // has none), and what it had read, for its failure evidence (#618).
  const failures = [];
  const recordFailure = (message, error = null, evidence = null) => failures.push({ message, error, evidence });
  // The limit on each evidence read: the crash probe's, stretched by
  // GLIGHT_TIMEOUT_SCALE as the run's env says.
  const limitMs = evidenceLimitMs(env);
  let baseline = null;
  // `variables` is the run's captured values, which the assertions' evaluator
  // reads (value_matches_variable); `settings` the run's timings and limits.
  const variables = {};
  // The root scope (#448): what the scenario declares (name -> type), which
  // capture_value checks and a call's `with` is typed against, and no scope
  // prefix. A subscenario call's steps run in a scope of their own
  // (src/run/tree.js childScope).
  const declaredVariables = blockTypes(scenario.variables);
  const scope = '';
  // `pollUntil` is how every waiting handler looks at the screen.
  const pollUntil = makePollUntil(settings, clock);
  const assertions = Array.isArray(scenario.assertions) ? scenario.assertions : [];
  // What the run remembers of the steps already done (statuses, snapshots).
  const state = createRunState(assertions);
  // Which step or assertion a retried screen read belongs to (#637).
  const readRetries = readRetryScope(bridge);
  const ctx = {
    scenario, bridge, store, evaluator, catalog, projectRoot, runId, clock, trace, recordFailure, settings, variables, pollUntil, state,
    declaredVariables, scope,
    // `glight run --update-references` (#281): every screenshot_match records
    // its capture as the baseline instead of comparing against one.
    updateReferences,
    // What `${env.NAME}` reads, and the run's secret set each value it
    // resolves to is added to (#535; src/run/variables.js). Every scope of
    // the run shares both: a call's ctx is a copy of its caller's.
    env, secrets,
    readRetries,
  };
  // The assertions that follow a step, once it (and its sub_steps) is done,
  // recorded through `recordCtx`, which every caller names: this ctx, or the
  // ctx of the attempt a subscenario call's inner step ran in
  // (src/run/tree.js holds those back until the call is decided).
  const afterStep = async (stepId, recordCtx) => {
    for (const assertion of assertions.filter((a) => a.after_step === stepId)) {
      await runAssertion(assertion, recordCtx);
    }
  };
  // The first step that failed, if any.
  let failedStep = null;

  // The step being run when an unexpected error (a store write, a bug)
  // escapes: it is recorded as `error` before the error propagates, so the
  // result says the run aborted and where.
  let current = null;
  try {
    trace.start();
    // The crash list before anything runs (#618), what a crash after a
    // failure is compared against.
    baseline = await startCrashBaseline({ bridge, store, limitMs });
    // Preconditions first, each a synthetic step `precondition_<n>` (1-based
    // position in device_actions), through the same runStep (src/run/tree.js).
    const deviceActions = scenario.preconditions && scenario.preconditions.device_actions;
    const setup = (Array.isArray(deviceActions) ? deviceActions : []).map((a, i) => {
      const step = { ...a, id: `precondition_${i + 1}` };
      return { step, perform: preconditionHandlerFor(step.action) };
    });
    const queue = [...setup, ...(scenario.steps || []).map((step) => ({ step, perform: handlerFor(step.action) }))];
    for (const { step, perform } of queue) {
      current = step;
      const { outcome, record } = await runStep(step, perform, ctx, afterStep);
      // A step only an agent can do is recorded, not failed; whatever follows
      // would run on a state nobody established, so the run ends here and
      // finalizes incomplete.
      if (outcome.kind === 'needs_agent') break;
      if (outcome.kind === 'failed') {
        recordFailure(`step ${step.id} (${step.action}): ${record.error_message}`, outcome.error, stepEvidence(step, outcome.error));
        failedStep = step.id;
        // Later steps would run against a screen nobody predicted; their
        // failures would only bury this one.
        break;
      }
      // A skipped step (a false condition, an optional miss) still has its
      // assertions run: they describe the screen the scenario expects either way.
      await afterStep(step.id, ctx);
    }
    // The reads after the stop belong to no step: a retry among them records
    // nothing (#637).
    await readRetries.within(null, () => recordEvidence({ failures, bridge, store, evaluator, scenario, platform, baseline, limitMs }));
  } catch (err) {
    recordAbort(store, current, err);
    throw err;
  } finally {
    readRetries.close();
  }

  // No status: what a run's records add up to is defined once, by
  // deriveRunStatus (src/result/outcome.js), applied when finalizeRun
  // finalizes the store.
  return { failures: failures.map(({ message, error }) => ({ message, error })), failedStep };
}

module.exports = { runScenario };
