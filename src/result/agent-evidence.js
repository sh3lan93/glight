'use strict';

// The agent's path to failure evidence (#618): `--evidence --scenario <path>`
// on `glight result add-step` and `glight result add-assertion`. An agent that
// replays a scenario itself says only which failure to record and when; glight
// reads every fact itself, through the same module as `glight run`
// (src/run/evidence.js), and classifies the target from the scenario.
//
// Two halves, because the verb's own record sits between them:
//
// - prepareAgentEvidence makes every refusal before the store or the device
//   is touched (all or nothing, as the verbs' other composite flags): the
//   step or assertion is then not recorded either.
// - collectAgentEvidence runs after the record: it reads the run's trace (no
//   device call after an engine timeout), reads the device, bounded, and
//   stores the entry. It never throws and never changes the verb's outcome.

const { fail } = require('../output/envelope');
const { loadScenarioContext } = require('./finalize-against-scenario');
const { crossCheck } = require('./scenario-check');
const { flattenSteps } = require('../scenario/steps');
const { toEvaluatorInput } = require('../assertion/fields');
const { envNamesRead } = require('../scenario/references');
const { readEnv } = require('../scenario/variables');
const { substitute } = require('../run/variables');
const { makeRedactor } = require('../run/secrets');
const { readTrace } = require('../observe/trace');
const { runTracePath } = require('../observe/paths');
const {
  failureEntry, evidenceLimitMs, readAfterStop, rootFacts, storeEvidence,
} = require('../run/evidence');

// What every refusal's hint names: the whole of what the agent passes.
const EVIDENCE_USAGE = '--evidence --scenario <path>';
const READ_BY_GLIGHT = `glight reads every fact of a failure itself; pass only \`${EVIDENCE_USAGE}\``;

// Options that would name a fact. None exists: an agent cannot type one
// (S37). Commander reports each as unknown; this says why, on the two verbs
// that take --evidence (see factOptionHint in src/cli.js).
const FACT_OPTIONS = Object.freeze(['--screen', '--app-in-front', '--crash', '--target-state', '--timed-out', '--elements']);
const EVIDENCE_VERBS = Object.freeze(['result add-step', 'result add-assertion']);

// The sentence for an unknown option of an evidence verb that names a fact,
// or `--evidence` given a value in one token (`--evidence=crash:none`); null
// for any other option. `flag` is the token up to its `=`.
function factOptionSentence(flag) {
  if (flag === '--evidence') return `\`--evidence\` takes no value: ${READ_BY_GLIGHT}.`;
  if (FACT_OPTIONS.includes(flag)) return `\`${flag}\` is not an option: ${READ_BY_GLIGHT}.`;
  return null;
}

const refuse = (message, hint) => ({
  failure: { envelope: fail('invalid_input', message, hint), exitKind: 'invalid_input' },
});

// The values of every `${env.NAME}` the scenario reads, masked in what this
// verb writes with the redactor `glight run` uses (S40).
function scenarioRedactor(scenario, env) {
  const secrets = new Set(envNamesRead(scenario).map((name) => readEnv(env, name)).filter(Boolean));
  return makeRedactor(secrets);
}

// The step or assertion the record names, in the loaded (expanded) scenario:
// `{ target, pattern }`, or `{ refusal }` when the scenario does not declare
// it. crossCheck (the finalize cross-check) decides what "declared" means.
function declared(scenario, { verb, stepId, assertionId }) {
  const wanted = verb === 'add-assertion'
    ? { scenario_id: null, steps: [], assertions: [{ assertion_id: assertionId }] }
    : { scenario_id: null, steps: [{ step_id: stepId }], assertions: [] };
  if (verb === 'add-assertion' && (assertionId === undefined || assertionId === null)) {
    return { refusal: '--evidence on add-assertion needs --assertion-id, the id the scenario declares' };
  }
  const problems = crossCheck(wanted, scenario);
  if (problems.length > 0) return { refusal: `--evidence: ${problems[0]}` };

  if (verb === 'add-assertion') {
    const assertion = (scenario.assertions || []).find((a) => a.id === assertionId);
    if (assertion.after_step !== stepId) {
      return { refusal: `--evidence: assertion "${assertionId}" belongs to step "${assertion.after_step}", not "${stepId}"` };
    }
    let input = {};
    try {
      input = toEvaluatorInput(assertion);
    } catch {
      // An assertion that cannot become an evaluator input has no target.
    }
    return { target: input.target ?? null, pattern: input.pattern ?? null };
  }
  const found = flattenSteps(scenario).find(({ step }) => step.id === stepId);
  const step = found ? found.step : {};
  return { target: step.target ?? null, pattern: step.target_pattern ?? null };
}

// The target and pattern with their `${name}` references replaced by what
// the run captured, as glight run substitutes a step before it acts (#618):
// an inner step (`<call>.<id>`) reads its call's scope, whose captures are
// recorded as `<call>.<name>`. A reference nothing captured leaves the
// target unclassified (null), never classified as written.
function substituted({ target, pattern }, stepId, captured, env) {
  const cut = String(stepId).lastIndexOf('.');
  const scope = cut === -1 ? '' : String(stepId).slice(0, cut + 1);
  const variables = Object.fromEntries(Object.entries(captured || {})
    .filter(([name]) => (scope ? name.startsWith(scope) && !name.slice(scope.length).includes('.') : !name.includes('.')))
    .map(([name, value]) => [name.slice(scope.length), value]));
  try {
    const read = (text) => (typeof text === 'string' ? substitute(text, variables, { env }) : text);
    return { target: read(target), pattern: read(pattern) };
  } catch {
    return { target: null, pattern: null };
  }
}

// Every refusal of `--evidence`, before the store or the device is touched.
// `opts`: { runId, scenarioId, scenario (the path), stepId, assertionId,
// verb ('add-step' | 'add-assertion'), operands (what commander left as
// arguments), stepStatus (the parsed status, add-step), verdict (the parsed
// verdict, add-assertion), judge (the raw --judge) }. Returns `{ failure }`
// or `{ ready }`, the store (redacting the scenario's secrets) the verb
// records through and what collectAgentEvidence needs.
function prepareAgentEvidence({ validators, resultStoreFactory, projectRoot, cwd, env = process.env }, opts) {
  const { runId, scenarioId, verb } = opts;
  const operands = opts.operands || [];
  if (operands.length > 0) {
    return refuse(`\`--evidence\` takes no value (got "${operands[0]}")`, `${READ_BY_GLIGHT}.`);
  }
  if (opts.scenario === undefined || opts.scenario === null || opts.scenario === '') {
    return refuse('--evidence needs --scenario <path>: the scenario the step and its target come from', `Pass \`${EVIDENCE_USAGE}\`.`);
  }
  if (verb === 'add-step' && !['failed', 'error'].includes(opts.stepStatus)) {
    return refuse(
      '--evidence records a failed step: --status must be fail or error',
      `Record the step without --evidence, or with --status fail and \`${EVIDENCE_USAGE}\`.`
    );
  }
  if (verb === 'add-assertion') {
    if (opts.judge === 'agent') {
      return refuse(
        '--evidence records a verdict glight assert decided, not one the agent judged (--judge agent)',
        `Drop --judge agent for a verdict glight assert decided false, with \`${EVIDENCE_USAGE}\`; otherwise drop --evidence.`
      );
    }
    if (!opts.verdict || opts.verdict.status !== 'failed') {
      return refuse(
        '--evidence records a failed assertion: --pass must be false',
        `Record the verdict without --evidence, or with --pass false and \`${EVIDENCE_USAGE}\`.`
      );
    }
  }

  const context = loadScenarioContext({ validators, resultStoreFactory, projectRoot, cwd }, { runId, scenarioId, scenario: opts.scenario });
  if (context.failure) return { failure: context.failure };
  const { scenario } = context;

  const target = declared(scenario, opts);
  if (target.refusal) {
    return refuse(target.refusal, `Pass the id the scenario declares (an expanded one such as \`call.step\` for a subscenario step), with \`${EVIDENCE_USAGE}\`.`);
  }

  const { redactDeep } = scenarioRedactor(scenario, env);
  const store = resultStoreFactory({ runId, scenarioId, projectRoot, redact: redactDeep });
  const held = store.failureEvidence();
  if (held && Array.isArray(held.failures) && held.failures.some((e) => e.by === 'glight')) {
    return refuse(
      `run ${runId} already holds failure evidence recorded by glight run; the two are never mixed`,
      `Record the step without --evidence, or in a run of its own with \`${EVIDENCE_USAGE}\`.`
    );
  }

  return {
    ready: {
      store,
      runId,
      appExpected: scenario.app_package ?? null,
      ...substituted(target, opts.stepId, store.capturedVariables(), env),
    },
  };
}

// What the run's trace says about the reads (S39): `{ timedOut, stop }`. The
// last verb.end marked `device: true` (the CLI's connectBridge marks every
// verb that uses the device), leaving out `glight screenshot`, is the last
// device verb: when it ended `timeout`, the entry says so and nothing is
// read. A `glight screenshot` after it (the failure screenshot the execute
// guide has the agent take before recording) does not hide that; when that
// screenshot itself timed out, nothing is read either, but it is not the
// failure, so `timed_out` stays false. No trace (GLIGHT_RUN_ID was not
// exported), or one that cannot be read: nothing to stop on.
function traceVerdict({ projectRoot, runId, env }) {
  let trace = null;
  try {
    trace = readTrace(runTracePath(projectRoot, runId, env), { projectRoot });
  } catch {
    trace = null;
  }
  if (!trace) return { timedOut: false, stop: false };
  // Only a verb that used the device (its verb.end carries `device: true`,
  // set by the CLI's one device seam) can decide: a verb that does not use
  // the device, run between the timeout and the record, hides nothing.
  const ends = trace.events.filter((e) => e && e.event === 'verb.end' && e.device === true && typeof e.verb === 'string');
  let last = -1;
  ends.forEach((e, i) => {
    if (e.verb !== 'screenshot') last = i;
  });
  const timedOut = last >= 0 && ends[last].error_kind === 'timeout';
  const after = ends.slice(last + 1);
  const shot = after[after.length - 1];
  return { timedOut, stop: timedOut || Boolean(shot && shot.error_kind === 'timeout') };
}

// Read and store the evidence of the record `prepareAgentEvidence` readied,
// for `step_id` / `assertion_id` as the verb recorded them. `openBridge(fn)`
// connects the way the device verbs do and runs `fn(bridge)`, or answers null
// when the session cannot be reached. Returns the entry as the store holds it,
// without `elements`, or null when nothing could be stored. Never throws.
async function collectAgentEvidence({ openBridge, projectRoot, env = process.env }, ready, { step_id, assertion_id = null }) {
  try {
    const { store, runId, appExpected, target, pattern } = ready;
    const { timedOut, stop } = traceVerdict({ projectRoot, runId, env });
    let read = null;
    if (!stop && typeof openBridge === 'function') {
      try {
        read = await openBridge((bridge) => readAfterStop({
          bridge,
          platform: null,
          readPlatform: true,
          appId: appExpected,
          start: store.crashBaseline(),
          needElements: true,
          limitMs: evidenceLimitMs(env),
        }));
      } catch {
        read = null;
      }
    }
    const root = rootFacts(read, appExpected);
    const entry = failureEntry({
      step_id,
      assertion_id,
      by: 'agent',
      timed_out: timedOut,
      target,
      pattern,
      elements: read ? read.elements : null,
      screenSize: root.screen,
    });
    const held = storeEvidence({ store, root, entries: [entry], matched: read ? read.matched : [] });
    const stored = held && held.failures.find((e) => e.step_id === entry.step_id && e.assertion_id === entry.assertion_id);
    if (!stored) return null;
    const shown = { ...stored };
    delete shown.elements;
    return shown;
  } catch {
    // Evidence must never change the verb's outcome.
    return null;
  }
}

module.exports = {
  EVIDENCE_USAGE,
  FACT_OPTIONS,
  EVIDENCE_VERBS,
  factOptionSentence,
  prepareAgentEvidence,
  collectAgentEvidence,
  traceVerdict,
};
