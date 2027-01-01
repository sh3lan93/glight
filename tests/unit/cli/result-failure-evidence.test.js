'use strict';

// #618, the agent's path (S36–S42): an agent that replays a scenario itself
// asks glight to record the facts of a failure with `--evidence --scenario
// <path>` on `result add-step` and `result add-assertion`. glight reads every
// fact itself (the agent types none), classifies the target from the
// scenario, reads nothing after an engine timeout in the run's trace, masks
// the scenario's `${env.NAME}` values, and never changes the verb's outcome.
// Every refusal comes before the store or the device is touched.
//
// The handlers are driven directly (handleResultAddStep /
// handleResultAddAssertion, then addAgentEvidence for the reads), with an
// injected `openBridge` over a fake bridge, beside
// tests/unit/cli/result-adjustments.test.js; the commander-level refusals
// (a value given to `--evidence`, an option naming a fact) and the wiring to
// the device factory go through buildProgram.

const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  buildProgram, handleResultAddStep, handleResultAddAssertion, handleResultFinalize, addAgentEvidence, finalizeRun,
} = require('../../../src/cli');
const { ResultStore } = require('../../../src/result/store');
const { createValidators } = require('../../../src/scenario/validator');
const { loadScenario } = require('../../../src/scenario/load');
const { exitCodeFor, EXIT } = require('../../../src/output/envelope');
const { createCliAjv } = require('../../../src/schemas/cli-ajv');
const { runTracePath } = require('../../../src/observe/paths');
const { readTrace } = require('../../../src/observe/trace');
const { CRASH_PROBE_TIMEOUT_MS } = require('../../../src/device/failure-probe');
const { toHtml } = require('../../../src/result/html');
const { toJUnit } = require('../../../src/result/junit');
const { replay } = require('../../helpers/replay');
const { makeFakeBridge, makeFakeClock, el } = require('../../helpers/fake-bridge');

const RESULT_SCHEMA = JSON.parse(fs.readFileSync(path.join(__dirname, '../../../src/schemas/result_schema.json'), 'utf8'));
const CONFIG_FIXTURE = path.join(__dirname, '..', '..', 'fixtures', 'config.json');
const RUN_ID = 'run_20270101_130000';
const SCREEN = { width: 1080, height: 2400 };
const APP = 'com.example.app';
const HINT = /--evidence --scenario <path>/;
const validators = createValidators();

let root;
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'glight-agent-evidence-')));
  fs.mkdirSync(path.join(root, '.glight'), { recursive: true });
  fs.copyFileSync(CONFIG_FIXTURE, path.join(root, '.glight', 'config.json'));
});
afterEach(() => {
  jest.useRealTimers();
  fs.rmSync(root, { recursive: true, force: true });
});

// Elements: one inside the screen, one listed below it.
const on = (text) => el(text, { bounds: [0, 100, 200, 200], center: [100, 150] });
const below = (text) => el(text, { bounds: [0, 3000, 200, 3100], center: [100, 3050] });

const step = (id, action, extra = {}) => ({ id, action, description: id, ...extra });
const tap = (id, target, extra = {}) => step(id, 'tap', { target, ...extra });
const exists = (id, after, target) => ({ id, after_step: after, type: 'element_exists', description: 'd', element_description: target });
const sc = (steps, assertions = [], extra = {}) => ({
  $schema_version: '2.2', scenario_id: 'shop', name: 'Shop', description: 'd', platform: 'android',
  app_package: APP, metadata: { app_version: 'debug', environment: 'ci' }, steps, assertions, ...extra,
});
const report = (id, process, timestamp = '2027-01-01T10:00:00Z') => ({ id, process, timestamp });

function writeScenario(doc, name = `${doc.scenario_id}.json`) {
  const file = path.join(root, 'scenarios', name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(doc));
  return file;
}

const resultPath = (runId = RUN_ID) => path.join(root, '.glight', 'results', `${runId}.json`);
const readResult = (runId = RUN_ID) => JSON.parse(fs.readFileSync(resultPath(runId), 'utf8'));
const resultText = (runId = RUN_ID) => (fs.existsSync(resultPath(runId)) ? fs.readFileSync(resultPath(runId), 'utf8') : null);

// The handler deps. `bridge` is what openBridge connects to; `reachable:
// false` is a session that cannot be reached (openBridge answers null, as the
// CLI's does when the device factory throws).
function deps({ bridge = null, reachable = true, env = {} } = {}) {
  return {
    resultStoreFactory: (o) => new ResultStore(o),
    memoryStoreFactory: null,
    projectRoot: root,
    validators,
    cwd: root,
    env,
    openBridge: async (fn) => (reachable && bridge ? fn(bridge) : null),
  };
}

async function addStep(d, opts) {
  return addAgentEvidence(d, handleResultAddStep(d, { runId: RUN_ID, ...opts }));
}
async function addAssertion(d, opts) {
  return addAgentEvidence(d, handleResultAddAssertion(d, { runId: RUN_ID, ...opts }));
}
const finalize = (d, scenario) => handleResultFinalize(d, { runId: RUN_ID, scenario, duration: 1 });

// The run's trace, as the CLI's finish() writes it: one verb.end per verb.
function writeTrace(events, runId = RUN_ID) {
  const file = runTracePath(root, runId, {});
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, events.map((e) => JSON.stringify({ ts: '2027-01-01T13:00:00.000Z', event: 'verb.end', src: 'cli', level: 'info', ...e })).join('\n') + '\n');
}
// A verb that went through the device seam (connectBridge) carries
// `device: true` on its verb.end; the others (result, guide, memory) do not.
const NO_DEVICE = new Set(['result', 'guide', 'memory']);
const verbEnd = (verb, errorKind, device = !NO_DEVICE.has(verb)) => ({
  verb,
  ...(errorKind ? { ok: false, error_kind: errorKind } : { ok: true }),
  ...(device ? { device: true } : {}),
});

function validateResult(result) {
  const ajv = createCliAjv();
  ajv.addFormat('date-time', true);
  const validate = ajv.compile(RESULT_SCHEMA);
  return validate(result) || validate.errors;
}

const CHECKOUT = sc([tap('open_home', 'Home'), tap('tap_checkout', 'Checkout')]);
const failCheckout = { stepId: 'tap_checkout', status: 'fail', errorMessage: 'no Checkout on screen', evidence: true };

describe('S36: an agent records evidence for the failed step that stops its run', () => {
  test('glight reads each fact once, classifies from the scenario, credits the agent; finalize validates', async () => {
    const file = writeScenario(CHECKOUT);
    const bridge = makeFakeBridge({ screenSize: SCREEN, elements: [[on('Home'), below('Checkout')]] });
    const d = deps({ bridge });
    handleResultAddStep(d, { runId: RUN_ID, scenarioId: 'shop', stepId: 'open_home', status: 'pass' });
    const r = await addStep(d, { ...failCheckout, scenarioId: 'shop', scenario: file });

    expect(r.exitKind).toBe('ok');
    expect(r.envelope.ok).toBe(true);
    const entry = {
      step_id: 'tap_checkout', assertion_id: null, by: 'agent', timed_out: false,
      target_state: 'off_screen', elements_truncated: false,
    };
    // The entry, without its elements; no root fact is printed (S37).
    expect(r.envelope.data.failure_evidence).toEqual(entry);
    expect(r.envelope.data.step).toMatchObject({ step_id: 'tap_checkout', status: 'failed' });
    // Each fact read once; the crash list is not read (no start list, S42).
    expect(bridge.methods().sort()).toEqual(['getForegroundApp', 'getScreenSize', 'listElements']);

    const f = finalize(d, file);
    expect(f.exitKind).toBe('test_failed');
    expect(exitCodeFor(f.exitKind)).toBe(EXIT.TEST_FAILED);
    const result = readResult();
    expect(result.failure_evidence).toEqual({
      screen: SCREEN,
      app_in_front: APP,
      app_expected: APP,
      crash: 'unknown',
      failures: [{
        ...entry,
        elements: [
          { text: 'Home', label: null, type: null, bounds: [0, 100, 200, 200] },
          { text: 'Checkout', label: null, type: null, bounds: [0, 3000, 200, 3100] },
        ],
      }],
    });
    expect(validateResult(result)).toBe(true);
  });

  test('without --evidence the data has no failure_evidence key and the device is never opened', async () => {
    const file = writeScenario(CHECKOUT);
    const bridge = makeFakeBridge();
    const d = deps({ bridge });
    const r = await addStep(d, { stepId: 'tap_checkout', status: 'fail', scenario: file });
    expect(r.exitKind).toBe('ok');
    expect('failure_evidence' in r.envelope.data).toBe(false);
    expect(bridge.calls).toEqual([]);
    expect('failure_evidence' in readResult()).toBe(false);
  });

  test('through the CLI: the device factory is the one the device verbs use, and is closed', async () => {
    const file = writeScenario(CHECKOUT);
    const bridge = makeFakeBridge({ screenSize: SCREEN, elements: [[below('Checkout')]] });
    const close = jest.fn(async () => {});
    const factory = jest.fn(async () => ({ bridge, close }));
    const emitted = [];
    await buildProgram({ projectRoot: root, cwd: root, deviceBridgeFactory: factory, emit: (r) => emitted.push(r), platform: 'darwin' })
      .parseAsync(['node', 'glight', 'result', 'add-step', '--run-id', RUN_ID, '--step-id', 'tap_checkout',
        '--status', 'fail', '--evidence', '--scenario', file]);
    expect(emitted).toHaveLength(1);
    expect(emitted[0].exitKind).toBe('ok');
    expect(emitted[0].envelope.data.failure_evidence).toMatchObject({ step_id: 'tap_checkout', by: 'agent', target_state: 'off_screen' });
    expect(factory).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
  });
});

// A commander-level refusal through the real program: the envelope toEnvelope
// builds from the CommanderError, as run() would emit it.
async function parseRefusal(args) {
  const { toEnvelope } = require('../../../src/cli');
  const emitted = [];
  const factory = jest.fn();
  try {
    await buildProgram({ projectRoot: root, cwd: root, deviceBridgeFactory: factory, emit: (r) => emitted.push(r), platform: 'darwin' })
      .parseAsync(['node', 'glight', 'result', ...args]);
  } catch (err) {
    emitted.push(toEnvelope(err));
  }
  expect(emitted).toHaveLength(1);
  expect(factory).not.toHaveBeenCalled();
  return emitted[0];
}

describe('S37: an agent cannot type a fact', () => {
  const stepArgs = (file) => ['add-step', '--run-id', RUN_ID, '--step-id', 'tap_checkout', '--status', 'fail', '--scenario', file];
  const assertionArgs = (file) => ['add-assertion', '--run-id', RUN_ID, '--step-id', 'open_home', '--assertion-id', 'home_shown',
    '--type', 'element_exists', '--pass', 'false', '--scenario', file];

  test.each([
    ['--evidence crash:none', ['--evidence', 'crash:none']],
    ['--evidence=crash:none', ['--evidence=crash:none']],
    ['--screen', ['--evidence', '--screen', '1080x2400']],
    ['--app-in-front', ['--evidence', '--app-in-front', APP]],
    ['--crash', ['--evidence', '--crash', 'none']],
    ['--target-state', ['--evidence', '--target-state', 'on_screen']],
    ['--timed-out', ['--evidence', '--timed-out']],
    ['--elements', ['--evidence', '--elements', '[]']],
    ['--crash without --evidence', ['--crash', 'none']],
  ])('add-step %s: invalid_input, exit 3, the hint names --evidence --scenario <path>, nothing recorded', async (_name, extra) => {
    const file = writeScenario(CHECKOUT);
    const r = await parseRefusal([...stepArgs(file), ...extra]);
    expect(r.exitKind).toBe('invalid_input');
    expect(exitCodeFor(r.exitKind)).toBe(EXIT.INVALID_INPUT);
    expect(r.envelope.hint).toMatch(HINT);
    expect(resultText()).toBeNull();
  });

  test.each([
    ['--evidence crash:none', ['--evidence', 'crash:none']],
    ['--target-state', ['--evidence', '--target-state', 'off_screen']],
    ['--timed-out', ['--evidence', '--timed-out']],
  ])('add-assertion %s is refused the same way', async (_name, extra) => {
    const file = writeScenario(sc([tap('open_home', 'Home')], [exists('home_shown', 'open_home', 'Home')]));
    const r = await parseRefusal([...assertionArgs(file), ...extra]);
    expect(r.exitKind).toBe('invalid_input');
    expect(r.envelope.hint).toMatch(HINT);
    expect(resultText()).toBeNull();
  });

  test('an in-progress result is left byte for byte as it was', async () => {
    const file = writeScenario(CHECKOUT);
    handleResultAddStep(deps(), { runId: RUN_ID, stepId: 'open_home', status: 'pass' });
    const before = resultText();
    const r = await parseRefusal([...stepArgs(file), '--evidence', '--crash', 'none']);
    expect(r.exitKind).toBe('invalid_input');
    expect(resultText()).toBe(before);
  });
});

describe('S38: what --evidence refuses, before the store or the device is touched', () => {
  const refused = async (d, fn, opts) => {
    const before = resultText();
    const r = fn(d, { runId: RUN_ID, ...opts });
    expect(r.exitKind).toBe('invalid_input');
    expect(exitCodeFor(r.exitKind)).toBe(EXIT.INVALID_INPUT);
    expect(r.evidence).toBeUndefined();
    await addAgentEvidence(d, r);
    expect(resultText()).toBe(before);
    return r;
  };

  test('1: --evidence without --scenario', async () => {
    const bridge = makeFakeBridge();
    const r = await refused(deps({ bridge }), handleResultAddStep, failCheckout);
    expect(r.envelope.error.message).toMatch(/--scenario/);
    expect(r.envelope.hint).toMatch(HINT);
    expect(bridge.calls).toEqual([]);
  });

  test.each(['pass', 'skipped'])('2: add-step --status %s', async (status) => {
    const file = writeScenario(CHECKOUT);
    const r = await refused(deps(), handleResultAddStep, { ...failCheckout, status, scenario: file });
    expect(r.envelope.hint).toMatch(HINT);
  });

  test('2: --status error is accepted', async () => {
    const file = writeScenario(CHECKOUT);
    const r = await addStep(deps({ bridge: makeFakeBridge() }), { ...failCheckout, status: 'error', scenario: file });
    expect(r.exitKind).toBe('ok');
    expect(r.envelope.data.failure_evidence).toMatchObject({ step_id: 'tap_checkout', by: 'agent' });
  });

  const ASSERTED = sc([tap('login', 'Login')], [exists('welcome_shown', 'login', 'Welcome')]);
  const welcome = { stepId: 'login', assertionId: 'welcome_shown', type: 'element_exists', pass: 'false', evidence: true };

  test.each([
    ['--pass true', { pass: 'true' }],
    ['--pass pending', { pass: 'pending' }],
    ['--judge agent', { pass: 'false', judge: 'agent' }],
  ])('3: add-assertion %s', async (_name, extra) => {
    const file = writeScenario(ASSERTED);
    const r = await refused(deps(), handleResultAddAssertion, { ...welcome, ...extra, scenario: file });
    expect(r.envelope.hint).toMatch(HINT);
  });

  test.each([
    ['a step id the scenario does not declare', handleResultAddStep, { ...failCheckout, stepId: 'tap_nothing' }],
    ['an assertion id it does not declare', handleResultAddAssertion, { ...welcome, assertionId: 'nope' }],
    ['an assertion under another step', handleResultAddAssertion, { ...welcome, stepId: 'open_home' }],
    ['an assertion with no --assertion-id', handleResultAddAssertion, { ...welcome, assertionId: undefined }],
  ])('4: %s', async (_name, fn, opts) => {
    const file = writeScenario(sc([tap('open_home', 'Home'), tap('tap_checkout', 'Checkout'), tap('login', 'Login')],
      [exists('welcome_shown', 'login', 'Welcome')]));
    const r = await refused(deps(), fn, { ...opts, scenario: file });
    expect(r.envelope.hint).toMatch(HINT);
  });

  test('5: an in-progress result that holds glight run\'s evidence', async () => {
    const file = writeScenario(CHECKOUT);
    const store = new ResultStore({ runId: RUN_ID, projectRoot: root });
    store.recordFailureEvidence({
      root: { screen: SCREEN, app_in_front: APP, app_expected: APP, crash: 'none' },
      entry: { step_id: 'open_home', assertion_id: null, by: 'glight', timed_out: false, target_state: null, elements: null, elements_truncated: false },
    });
    const r = await refused(deps(), handleResultAddStep, { ...failCheckout, scenario: file });
    expect(r.envelope.error.message).toMatch(/glight run/);
    expect(r.envelope.hint).toMatch(HINT);
  });

  test('6: a scenario that cannot be loaded', async () => {
    const file = path.join(root, 'scenarios', 'broken.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '{ not json');
    await refused(deps(), handleResultAddStep, { ...failCheckout, scenario: file });
    await refused(deps(), handleResultAddStep, { ...failCheckout, scenario: path.join(root, 'scenarios', 'missing.json') });
  });

  // A path the workspace rules refuse fails as every scenario load does: the
  // loader's own typed refusal, kind `environment` (exit 5), the same as
  // `result finalize --scenario` and `glight run` give for it. Nothing is
  // recorded and no device call is made.
  test('6: a path the workspace rules refuse (a symlink) fails as the loader does, with nothing recorded', async () => {
    const real = writeScenario(CHECKOUT, 'real.json');
    const link = path.join(root, 'scenarios', 'link.json');
    fs.symlinkSync(real, link);
    const bridge = makeFakeBridge();
    const d = deps({ bridge });
    const r = handleResultAddStep(d, { runId: RUN_ID, ...failCheckout, scenario: link });
    expect(r.envelope.ok).toBe(false);
    expect(r.exitKind).toBe(finalize(d, link).exitKind);
    expect(r.evidence).toBeUndefined();
    expect(resultText()).toBeNull();
    expect(bridge.calls).toEqual([]);
  });
});

describe('S39: evidence never changes the outcome; nothing is read after an engine timeout', () => {
  // The same record and finalize with and without --evidence, in two runs.
  async function both(d, opts, file) {
    const without = handleResultAddStep(d, { runId: 'run_20270101_130001', ...opts, evidence: undefined });
    const withIt = await addStep(d, { ...opts, scenario: file });
    const f0 = handleResultFinalize(d, { runId: 'run_20270101_130001', scenario: file, duration: 1 });
    const f1 = finalize(d, file);
    return { without, withIt, f0, f1 };
  }
  const strip = ({ failure_evidence: _f, ...rest }) => rest;
  const same = ({ without, withIt, f0, f1 }) => {
    expect(withIt.exitKind).toBe(without.exitKind);
    expect(withIt.envelope.ok).toBe(without.envelope.ok);
    expect(withIt.envelope.hint).toBe(without.envelope.hint);
    expect({ ...strip(withIt.envelope.data), run_id: null }).toEqual({ ...without.envelope.data, run_id: null });
    expect(f1.exitKind).toBe(f0.exitKind);
    expect(f1.envelope.error.message.replace(RUN_ID, 'X')).toBe(f0.envelope.error.message.replace('run_20270101_130001', 'X'));
    expect(f1.envelope.data.status).toBe(f0.envelope.data.status);
  };

  test('(a) the session cannot be reached: recorded as asked, every fact null, crash unknown', async () => {
    const file = writeScenario(CHECKOUT);
    const d = deps({ reachable: false });
    const out = await both(d, failCheckout, file);
    same(out);
    expect(out.withIt.envelope.data.failure_evidence).toEqual({
      step_id: 'tap_checkout', assertion_id: null, by: 'agent', timed_out: false, target_state: null, elements_truncated: false,
    });
    expect(readResult().failure_evidence).toMatchObject({ screen: null, app_in_front: null, app_expected: APP, crash: 'unknown' });
  });

  test('(a) the screen-size read throws and the foreground read hangs past its limit', async () => {
    const file = writeScenario(CHECKOUT);
    const bridge = makeFakeBridge({
      elements: [[below('Checkout')]],
      methods: {
        getScreenSize: () => { throw new Error('screen size unreadable'); },
        getForegroundApp: () => new Promise(() => {}),
      },
    });
    const d = deps({ bridge });
    jest.useFakeTimers();
    let settled = false;
    const p = both(d, failCheckout, file).finally(() => { settled = true; });
    let elapsed = 0;
    while (!settled) {
      await jest.advanceTimersByTimeAsync(500);
      elapsed += 500;
      if (elapsed > 600000) throw new Error('never settled');
    }
    const out = await p;
    same(out);
    // The hang took one limit, and nothing was read after it.
    expect(elapsed).toBeGreaterThanOrEqual(CRASH_PROBE_TIMEOUT_MS);
    expect(bridge.methods()).toEqual(['getScreenSize', 'getForegroundApp']);
    expect(readResult().failure_evidence).toMatchObject({ screen: null, app_in_front: null, crash: 'unknown' });
    // No screen size: the target cannot be classified.
    expect(out.withIt.envelope.data.failure_evidence).toMatchObject({ timed_out: false, target_state: null });
  });

  test.each([
    ['with no failure screenshot after it', [verbEnd('tap', 'timeout')]],
    ['with a failure screenshot that worked after it', [verbEnd('tap', 'timeout'), verbEnd('screenshot')]],
    ['with result verbs and a screenshot after it', [verbEnd('elements'), verbEnd('tap', 'timeout'), verbEnd('result'), verbEnd('screenshot'), verbEnd('result')]],
    ['with verbs that do not use the device after it', [verbEnd('tap', 'timeout'), verbEnd('guide'), verbEnd('memory'), verbEnd('screenshot'), verbEnd('result')]],
  ])('(b) the last device verb timed out, %s: no device call, timed_out true', async (_name, events) => {
    const file = writeScenario(CHECKOUT);
    writeTrace(events);
    const bridge = makeFakeBridge();
    const d = deps({ bridge });
    const out = await both(d, failCheckout, file);
    same(out);
    expect(bridge.calls).toEqual([]);
    expect(out.withIt.envelope.data.failure_evidence).toEqual({
      step_id: 'tap_checkout', assertion_id: null, by: 'agent', timed_out: true, target_state: null, elements_truncated: false,
    });
    expect(readResult().failure_evidence).toMatchObject({ screen: null, app_in_front: null, crash: 'unknown' });
  });

  test('(b) a failure screenshot that itself timed out stops the reads, but does not set timed_out', async () => {
    const file = writeScenario(CHECKOUT);
    writeTrace([verbEnd('tap', 'device'), verbEnd('screenshot', 'timeout')]);
    const bridge = makeFakeBridge();
    const out = await both(deps({ bridge }), failCheckout, file);
    same(out);
    expect(bridge.calls).toEqual([]);
    expect(out.withIt.envelope.data.failure_evidence).toMatchObject({ timed_out: false });
  });

  test('(b) a device verb that did not time out: the reads happen', async () => {
    const file = writeScenario(CHECKOUT);
    writeTrace([verbEnd('tap', 'timeout'), verbEnd('tap', 'device'), verbEnd('screenshot')]);
    const bridge = makeFakeBridge({ screenSize: SCREEN, elements: [[below('Checkout')]] });
    const r = await addStep(deps({ bridge }), { ...failCheckout, scenario: file });
    expect(bridge.methods()).toContain('getScreenSize');
    expect(r.envelope.data.failure_evidence).toMatchObject({ timed_out: false, target_state: 'off_screen' });
  });

  test('(b) a timeout on a verb.end that did not use the device decides nothing: the reads happen', async () => {
    const file = writeScenario(CHECKOUT);
    writeTrace([verbEnd('tap'), verbEnd('guide', 'timeout', false)]);
    const bridge = makeFakeBridge({ screenSize: SCREEN, elements: [[below('Checkout')]] });
    const r = await addStep(deps({ bridge }), { ...failCheckout, scenario: file });
    expect(bridge.methods()).toContain('getScreenSize');
    expect(r.envelope.data.failure_evidence).toMatchObject({ timed_out: false, target_state: 'off_screen' });
  });

  test('(b) the device mark comes from the device seam: a device verb carries it, one that does not use the device does not', async () => {
    const spies = [
      jest.spyOn(process.stdout, 'write').mockImplementation(() => true),
      jest.spyOn(process, 'exit').mockImplementation(() => {}),
    ];
    const saved = process.env.GLIGHT_RUN_ID;
    process.env.GLIGHT_RUN_ID = RUN_ID;
    const factory = (fail) => async () => {
      if (fail) throw Object.assign(new Error('connect timed out'), { kind: 'timeout' });
      return { bridge: makeFakeBridge({ screenSize: SCREEN, elements: [[on('Home')]] }), close: async () => {} };
    };
    try {
      for (const [argv, fail] of [[['elements'], false], [['elements'], true], [['guide', 'execute'], false]]) {
        await buildProgram({ projectRoot: root, deviceBridgeFactory: factory(fail), clock: makeFakeClock(), platform: 'darwin' })
          .parseAsync(['node', 'glight', ...argv]);
      }
    } finally {
      spies.forEach((s) => s.mockRestore());
      if (saved === undefined) delete process.env.GLIGHT_RUN_ID;
      else process.env.GLIGHT_RUN_ID = saved;
    }
    const ends = readTrace(runTracePath(root, RUN_ID, {}), { projectRoot: root }).events.filter((e) => e.event === 'verb.end');
    expect(ends.map((e) => [e.verb, e.device === true])).toEqual([['elements', true], ['elements', true], ['guide', false]]);
    // A connect the device did not answer in time is a device verb that timed out.
    expect(ends[1].error_kind).toBe('timeout');
  });

  test('(c) no run trace: the reads are made and timed_out is false', async () => {
    const file = writeScenario(CHECKOUT);
    expect(fs.existsSync(runTracePath(root, RUN_ID, {}))).toBe(false);
    const bridge = makeFakeBridge({ screenSize: SCREEN, elements: [[below('Checkout')]] });
    const out = await both(deps({ bridge }), failCheckout, file);
    same(out);
    expect(bridge.methods().sort()).toEqual(['getForegroundApp', 'getScreenSize', 'listElements']);
    expect(out.withIt.envelope.data.failure_evidence).toMatchObject({ timed_out: false, target_state: 'off_screen' });
  });
});

describe('S40: secrets are masked using the scenario', () => {
  test('a value the scenario reads through ${env.NAME}, shown on screen, is in no output', async () => {
    const PASSWORD = 'Sh0p-pa55word';
    const file = writeScenario(sc([
      step('type_password', 'type', { value: '${env.SHOP_PASSWORD}' }),
      tap('tap_checkout', 'Checkout'),
    ]));
    const bridge = makeFakeBridge({ screenSize: SCREEN, elements: [[on(PASSWORD), below('Checkout')]] });
    const d = deps({ bridge, env: { SHOP_PASSWORD: PASSWORD } });
    handleResultAddStep(d, { runId: RUN_ID, stepId: 'type_password', status: 'pass' });
    const r = await addStep(d, { ...failCheckout, scenario: file });
    expect(r.exitKind).toBe('ok');
    const inProgress = resultText();
    expect(JSON.parse(inProgress).failure_evidence.failures[0].elements.map((e) => e.text)).toEqual(['***', 'Checkout']);

    const f = finalize(d, file);
    expect(f.exitKind).toBe('test_failed');
    const finalized = resultText();
    const result = JSON.parse(finalized);
    const outputs = {
      inProgress,
      finalized,
      envelope: JSON.stringify(r.envelope),
      finalizeEnvelope: JSON.stringify(f.envelope),
      html: toHtml([result]).html,
      junit: toJUnit([result]).xml,
    };
    for (const [name, text] of Object.entries(outputs)) {
      expect([name, text.includes(PASSWORD)]).toEqual([name, false]);
    }
  });
});

describe('S41: an agent\'s evidence for a failed assertion and a sub-step', () => {
  test('(a) a failed CLI-decided assertion, classified from its own target after one element read', async () => {
    const file = writeScenario(sc([tap('login', 'Login')], [exists('welcome_shown', 'login', 'Welcome')]));
    const bridge = makeFakeBridge({ screenSize: SCREEN, elements: [[on('Login'), below('Welcome')]] });
    const d = deps({ bridge });
    handleResultAddStep(d, { runId: RUN_ID, stepId: 'login', status: 'pass' });
    const r = await addAssertion(d, {
      stepId: 'login', assertionId: 'welcome_shown', type: 'element_exists', pass: 'false', evidence: true, scenario: file,
    });
    expect(r.exitKind).toBe('ok');
    expect(r.envelope.data.assertion).toMatchObject({ assertion_id: 'welcome_shown', status: 'failed' });
    expect(r.envelope.data.failure_evidence).toEqual({
      step_id: 'login', assertion_id: 'welcome_shown', by: 'agent', timed_out: false, target_state: 'off_screen', elements_truncated: false,
    });
    expect(bridge.of('listElements')).toHaveLength(1);
    const f = finalize(d, file);
    expect(f.exitKind).toBe('test_failed');
    expect(readResult().failure_evidence.failures).toEqual([expect.objectContaining({ assertion_id: 'welcome_shown', by: 'agent' })]);
  });

  test('(b) a failed sub-step recorded as open_cart.tap_cart is classified from the subscenario\'s target', async () => {
    fs.mkdirSync(path.join(root, '.glight', 'subscenarios'), { recursive: true });
    fs.writeFileSync(path.join(root, '.glight', 'subscenarios', 'cart.json'), JSON.stringify({
      $schema_version: '2.2', subscenario_id: 'cart', steps: [tap('tap_cart', 'Cart')], assertions: [],
    }));
    const file = writeScenario(sc([step('open_cart', 'run_scenario', { subscenario: 'cart' })]));
    const bridge = makeFakeBridge({ screenSize: SCREEN, elements: [[on('Cart')]] });
    const d = deps({ bridge });
    const r = await addStep(d, { stepId: 'open_cart.tap_cart', status: 'fail', evidence: true, scenario: file });
    expect(r.exitKind).toBe('ok');
    expect(r.envelope.data.failure_evidence).toMatchObject({ step_id: 'open_cart.tap_cart', by: 'agent', target_state: 'on_screen' });
  });

  test('(c) the same step id recorded twice: one entry, the last recorded', async () => {
    const file = writeScenario(CHECKOUT);
    let n = 0;
    const bridge = makeFakeBridge({
      screenSize: SCREEN,
      elements: () => { n += 1; return n === 1 ? [below('Checkout')] : [on('Checkout')]; },
    });
    const d = deps({ bridge });
    await addStep(d, { ...failCheckout, scenario: file });
    await addStep(d, { ...failCheckout, scenario: file });
    const { failures } = readResult().failure_evidence;
    expect(failures).toEqual([expect.objectContaining({ step_id: 'tap_checkout', by: 'agent', target_state: 'on_screen' })]);
  });
});

describe('S42: a glight run that stopped incomplete meets the agent\'s evidence', () => {
  // glight run reads the start crash list, then stops at a needs_agent step:
  // the in-progress file handleRun leaves holds the start list, private.
  async function runUntilIncomplete(file, { startList }) {
    const loaded = loadScenario(validators, file, { projectRoot: root });
    if (loaded.failure) throw new Error(JSON.stringify(loaded.failure.envelope));
    const bridge = makeFakeBridge({
      screenSize: SCREEN,
      elements: [[on('Home')]],
      methods: { listCrashes: () => (typeof startList === 'function' ? startList() : startList) },
    });
    const r = await replay(
      {
        bridge, env: {}, resultStoreFactory: (o) => new ResultStore(o), memoryStoreFactory: null,
        projectRoot: root, finalizeRun, clock: makeFakeClock(), loadConfig: () => null,
      },
      { scenario: loaded.scenario, runId: RUN_ID, file, sha256: loaded.sha256, deviceId: null }
    );
    expect(r.exitKind).toBe('incomplete');
    return readResult();
  }

  // clear_app_data is an action glight run hands to the agent (needs_agent).
  const PICK = (assertions = []) => sc([tap('open_home', 'Home'), step('pick_color', 'clear_app_data')], assertions);

  test('the end list is compared with the start list glight run kept: crash found, r2 in crashes, no baseline in the result', async () => {
    const file = writeScenario(PICK());
    const held = await runUntilIncomplete(file, { startList: [report('r1', APP)] });
    expect(held._crash_baseline).toEqual([report('r1', APP)]);
    expect('failure_evidence' in held).toBe(false);

    const bridge = makeFakeBridge({ screenSize: SCREEN, methods: { listCrashes: () => [report('r1', APP), report('r2', APP)] } });
    const d = deps({ bridge });
    const r = await addStep(d, { stepId: 'pick_color', status: 'fail', evidence: true, scenario: file });
    expect(r.exitKind).toBe('ok');
    const f = finalize(d, file);
    expect(f.exitKind).toBe('test_failed');
    expect(exitCodeFor(f.exitKind)).toBe(EXIT.TEST_FAILED);
    const result = readResult();
    expect(result.status).toBe('failed');
    expect(result.failure_evidence.crash).toBe('found');
    expect(result.failure_evidence.failures).toEqual([expect.objectContaining({ step_id: 'pick_color', by: 'agent' })]);
    expect(result.crashes.map((c) => c.crash_id)).toEqual(['r2']);
    expect('_crash_baseline' in result).toBe(false);
    expect(JSON.stringify(result)).not.toContain('_crash_baseline');
    expect(validateResult(result)).toBe(true);
  });

  // The agent's path has no device lookup: the platform is read through the
  // bridge, bounded, only when a new report is not the app's by its process.
  test('an iOS report named by its program reads found from its own text; the platform is read for it', async () => {
    const IPS = fs.readFileSync(path.join(__dirname, '..', '..', 'fixtures', 'device', 'ios-crash-report.ips'), 'utf8');
    const file = writeScenario(PICK());
    await runUntilIncomplete(file, { startList: [report('r1', APP)] });
    const bridge = makeFakeBridge({
      platform: 'ios', screenSize: SCREEN,
      methods: { listCrashes: () => [report('r1', APP), report('r2', 'Runner')], getCrash: () => IPS },
    });
    const d = deps({ bridge });
    await addStep(d, { stepId: 'pick_color', status: 'fail', evidence: true, scenario: file });
    finalize(d, file);
    const result = readResult();
    expect(result.failure_evidence.crash).toBe('found');
    expect(result.crashes.map((c) => c.crash_id)).toEqual(['r2']);
    expect(bridge.of('getPlatform')).toHaveLength(1);
    expect(bridge.of('getCrash').map((c) => c.args)).toEqual([['r2']]);
  });

  test('on Android the same report reads unknown and no text is read; a report named by the app ID needs no platform', async () => {
    const file = writeScenario(PICK());
    await runUntilIncomplete(file, { startList: [report('r1', APP)] });
    const android = makeFakeBridge({ platform: 'android', methods: { listCrashes: () => [report('r1', APP), report('r2', 'Runner')], getCrash: () => 'x' } });
    await addStep(deps({ bridge: android }), { stepId: 'pick_color', status: 'fail', evidence: true, scenario: file });
    expect(readResult().failure_evidence.crash).toBe('unknown');
    expect(android.of('getPlatform')).toHaveLength(1);
    expect(android.of('getCrash')).toHaveLength(0);

    const byProcess = makeFakeBridge({ methods: { listCrashes: () => [report('r1', APP), report('r3', APP)] } });
    await addStep(deps({ bridge: byProcess }), { stepId: 'pick_color', status: 'fail', evidence: true, scenario: file });
    expect(readResult().failure_evidence.crash).toBe('found');
    expect(byProcess.of('getPlatform')).toHaveLength(0);
  });

  test('a start read that failed: crash unknown', async () => {
    const file = writeScenario(PICK());
    const held = await runUntilIncomplete(file, { startList: () => { throw new Error('crash list unavailable'); } });
    expect('_crash_baseline' in held).toBe(false);
    const bridge = makeFakeBridge({ screenSize: SCREEN, methods: { listCrashes: () => [report('r2', APP)] } });
    const d = deps({ bridge });
    await addStep(d, { stepId: 'pick_color', status: 'fail', evidence: true, scenario: file });
    finalize(d, file);
    const result = readResult();
    expect(result.failure_evidence.crash).toBe('unknown');
    expect(bridge.of('listCrashes')).toHaveLength(0);
    expect(result.crashes || []).toEqual([]);
  });

  // The other half of S42, a finalize that derives incomplete or passed,
  // cannot follow an --evidence record: the flag comes only with a failed or
  // errored step or a failed assertion, so the run derives failed or error.
  // The store's rule (the entries wait under _failure_evidence) is pinned in
  // tests/unit/result/store-failure-evidence.test.js. Here: the incomplete
  // file glight run leaves holds no evidence key, and the agent's record on
  // it is the run's only entry.
  test('the incomplete file glight run leaves holds no evidence; the agent\'s record is the only entry', async () => {
    const file = writeScenario(PICK());
    const held = await runUntilIncomplete(file, { startList: [report('r1', APP)] });
    expect('failure_evidence' in held).toBe(false);
    expect('_failure_evidence' in held).toBe(false);
    const bridge = makeFakeBridge({ screenSize: SCREEN, methods: { listCrashes: () => [report('r1', APP)] } });
    await addStep(deps({ bridge }), { stepId: 'pick_color', status: 'fail', evidence: true, scenario: file });
    const inProgress = readResult();
    expect(inProgress.failure_evidence.failures).toEqual([expect.objectContaining({ step_id: 'pick_color', by: 'agent' })]);
    expect(inProgress.failure_evidence.crash).toBe('none');
  });
});

describe('a target that reads a captured variable', () => {
  const VARIABLE = sc([tap('open_home', 'Home', { target: 'Home' }), tap('tap_product', '${product}')], [], {
    variables: { product: { type: 'string', description: 'the product to open' } },
  });

  test('is classified with the value the run captured, as glight run would', async () => {
    const file = writeScenario(VARIABLE);
    const bridge = makeFakeBridge({ screenSize: SCREEN, elements: [[on('Home'), below('Checkout')]] });
    const d = deps({ bridge });
    handleResultAddStep(d, { runId: RUN_ID, scenarioId: 'shop', stepId: 'open_home', status: 'pass', capture: ['product=Checkout'] });
    const r = await addStep(d, { stepId: 'tap_product', status: 'fail', errorMessage: 'no match', evidence: true, scenarioId: 'shop', scenario: file });
    expect(r.envelope.data.failure_evidence.target_state).toBe('off_screen');
  });

  test('that nothing captured leaves the target unclassified, never not_listed', async () => {
    const file = writeScenario(VARIABLE);
    const bridge = makeFakeBridge({ screenSize: SCREEN, elements: [[on('Home')]] });
    const d = deps({ bridge });
    const r = await addStep(d, { stepId: 'tap_product', status: 'fail', errorMessage: 'no match', evidence: true, scenarioId: 'shop', scenario: file });
    expect(r.exitKind).toBe('ok');
    expect(r.envelope.data.failure_evidence.target_state).toBeNull();
  });
});
