'use strict';

// `glight run` records the facts of a failure (#618): the root facts (screen,
// app in front, app expected, crash) and one entry per failure, built from
// what the failing step or assertion had already read. Driven through
// handleRun (the replay helper) on a fake bridge; the crash list, the crash
// text and the app in front are scripted through `methods`. The fake bridge
// has no listCrashes by default, which is how "the same run without this
// feature" is scripted.

const fs = require('fs');
const os = require('os');
const path = require('path');

const { createCliAjv } = require('../../../src/schemas/cli-ajv');
const { exitCodeFor, EXIT } = require('../../../src/output/envelope');
const { callTimeoutError } = require('../../../src/device/device-call');
const { CrashListUnverifiableError } = require('../../../src/device/crash-model');
const { CRASH_PROBE_TIMEOUT_MS } = require('../../../src/device/failure-probe');
const { createValidators } = require('../../../src/scenario/validator');
const { loadScenario } = require('../../../src/scenario/load');
const { ResultStore } = require('../../../src/result/store');
const { finalizeRun } = require('../../../src/cli');
const { workspaceDir } = require('../../../src/workspace/layout');
const { replay } = require('../../helpers/replay');
const { makeFakeBridge, makeFakeClock, el } = require('../../helpers/fake-bridge');
const { solidPng, writePng } = require('../../helpers/png');

const RUN_ID = 'run_20270101_120000';
const SCREEN = { width: 1080, height: 2400 };
const IOS_REPORT = fs.readFileSync(path.join(__dirname, '..', '..', 'fixtures', 'device', 'ios-crash-report.ips'), 'utf8');
const CONFIG_FIXTURE = path.join(__dirname, '..', '..', 'fixtures', 'config.json');
const validators = createValidators();

let root;
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'glight-run-evidence-')));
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
  $schema_version: '2.1', scenario_id: 'demo', app_package: 'com.example.app', steps, assertions, ...extra,
});

// listCrashes answering `start` on its first call and `end` after; an entry
// that is a function is called, so it can throw.
const crashList = (start, end) => ({
  listCrashes: (_args, n) => {
    const answer = n === 1 ? start : end;
    return typeof answer === 'function' ? answer() : answer;
  },
});
const report = (id, process, timestamp = '2027-01-01T10:00:00Z') => ({ id, process, timestamp });

const resultFile = () => JSON.parse(fs.readFileSync(path.join(workspaceDir(root), 'results', `${RUN_ID}.json`), 'utf8'));

async function run(scenario, {
  elements = [[on('Home')]], methods = {}, platform, screenSize = SCREEN, env = {}, screenshots = null, input = {},
} = {}) {
  const file = path.join(root, `${scenario.scenario_id}.json`);
  if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify(scenario));
  const bridge = makeFakeBridge({ elements, methods, platform, screenSize, screenshots });
  const r = await replay(
    {
      bridge,
      env,
      resultStoreFactory: (args) => new ResultStore(args),
      memoryStoreFactory: null,
      projectRoot: root,
      finalizeRun,
      clock: makeFakeClock(),
      loadConfig: () => null,
    },
    { scenario, runId: RUN_ID, file, sha256: 'a'.repeat(64), deviceId: null, ...input }
  );
  const result = resultFile();
  return { r, bridge, result, ev: result.failure_evidence };
}

// Run with jest's fake timers, advancing them until the run settles: how a
// read that hangs reaches its limit.
async function runHanging(scenario, opts, { stepMs = 500 } = {}) {
  jest.useFakeTimers();
  let done = false;
  const p = run(scenario, opts).finally(() => { done = true; });
  let elapsed = 0;
  while (!done) {
    await jest.advanceTimersByTimeAsync(stepMs);
    elapsed += stepMs;
    if (elapsed > 600000) throw new Error('the run never settled');
  }
  return p;
}

const never = () => new Promise(() => {});
const after = (bridge, method) => {
  const names = bridge.methods();
  return names.slice(names.lastIndexOf(method) + 1);
};

function validateResult(result) {
  const ajv = createCliAjv();
  ajv.addFormat('date-time', true);
  const validate = ajv.compile(require('../../../src/schemas/result_schema.json'));
  return validate(result) || validate.errors;
}

describe('S1: a failed run records every root fact', () => {
  test('the whole shape, the status, the exit code and the schema', async () => {
    const { r, result, ev } = await run(sc([tap('tap_checkout', 'Checkout')]), { methods: crashList([], []) });
    expect(ev).toEqual({
      screen: { width: 1080, height: 2400 },
      app_in_front: 'com.example.app',
      app_expected: 'com.example.app',
      crash: 'none',
      failures: [{
        step_id: 'tap_checkout',
        assertion_id: null,
        by: 'glight',
        timed_out: false,
        target_state: 'not_listed',
        elements: [{ text: 'Home', label: null, type: null, bounds: [0, 100, 200, 200] }],
        elements_truncated: false,
      }],
    });
    expect(result.status).toBe('failed');
    expect(r.exitKind).toBe('test_failed');
    expect(exitCodeFor(r.exitKind)).toBe(EXIT.TEST_FAILED);
    expect(validateResult(result)).toBe(true);
    // Never a private key in a finalized failed result.
    expect(result).not.toHaveProperty('_crash_baseline');
  });
});

describe('S2: a passing run has no evidence', () => {
  test('a run that passes', async () => {
    const { r, result } = await run(sc([tap('tap_checkout', 'Checkout')]), {
      elements: [[on('Checkout')]], methods: crashList([], []),
    });
    expect(r.exitKind).toBe('ok');
    expect('failure_evidence' in result).toBe(false);
    expect('_failure_evidence' in result).toBe(false);
  });

  test('a run that passes after an optional miss', async () => {
    const { r, result } = await run(sc([tap('tap_promo', 'Promo', { optional: true }), tap('tap_home', 'Home')]), {
      methods: crashList([], []),
    });
    expect(r.exitKind).toBe('ok');
    expect('failure_evidence' in result).toBe(false);
    expect(result.adjustments.map((a) => a.kind)).toContain('failure_skipped');
  });
});

describe('S3: a run that stops incomplete has no evidence', () => {
  test('a needs_agent step', async () => {
    const { r, result } = await run(sc([tap('tap_home', 'Home'), step('wifi_off', 'disable_wifi')]), {
      methods: crashList([report('r1', 'x')], []),
    });
    expect(r.exitKind).toBe('incomplete');
    expect(exitCodeFor(r.exitKind)).toBe(EXIT.INCOMPLETE);
    expect('failure_evidence' in result).toBe(false);
    expect('_failure_evidence' in result).toBe(false);
    // The start list waits, private, for an agent that finishes the run.
    expect(result._crash_baseline).toEqual([report('r1', 'x')]);
  });
});

describe('target_state from what the step read', () => {
  test('S4: a listed target on screen whose tap call fails is on_screen', async () => {
    const { ev } = await run(sc([tap('tap_pay', 'Pay')]), {
      elements: [[on('Pay')]], methods: { tap: () => { throw new Error('the engine refused the tap'); } },
    });
    expect(ev.failures).toEqual([expect.objectContaining({ step_id: 'tap_pay', target_state: 'on_screen', timed_out: false })]);
  });

  test('S10: a wait_for_element that ran out with the target below the screen is off_screen', async () => {
    const { ev, bridge } = await run(sc([step('wait_done', 'wait_for_element', { target: 'Done', timeout_ms: 2000 })]), {
      elements: [[below('Done')]],
    });
    expect(ev.failures).toEqual([expect.objectContaining({ step_id: 'wait_done', target_state: 'off_screen', timed_out: false })]);
    expect(after(bridge, 'listElements')).not.toContain('listElements');
    expect(bridge.methods().filter((m) => m === 'listElements').length).toBeGreaterThan(1);
    // No element read after the step's own last one.
    const last = bridge.methods().lastIndexOf('listElements');
    expect(bridge.methods().slice(last + 1)).toEqual(['getScreenSize', 'screenshot', 'getScreenSize', 'getForegroundApp']);
  });

  test('S10: a scroll_to_element that used all its swipes with the target never listed is not_listed', async () => {
    const { ev, bridge } = await run(sc([step('find_footer', 'scroll_to_element', { target: 'Footer' })]));
    expect(ev.failures).toEqual([expect.objectContaining({ step_id: 'find_footer', target_state: 'not_listed', timed_out: false })]);
    expect(bridge.of('swipe').length).toBeGreaterThan(0);
    const last = bridge.methods().lastIndexOf('listElements');
    expect(bridge.methods().slice(last + 1)).toEqual(['getScreenSize', 'screenshot', 'getScreenSize', 'getForegroundApp']);
  });
});

describe('subscenario calls', () => {
  const CART = {
    $schema_version: '2.2',
    subscenario_id: 'cart',
    steps: [step('tap_a', 'tap', { target: 'A' }), step('tap_b', 'tap', { target: 'B' }), step('tap_cart', 'tap', { target: 'Cart' })],
    assertions: [],
  };

  function load(caller, sub = CART) {
    fs.mkdirSync(path.join(root, '.glight', 'subscenarios'), { recursive: true });
    fs.copyFileSync(CONFIG_FIXTURE, path.join(root, '.glight', 'config.json'));
    fs.writeFileSync(path.join(root, '.glight', 'subscenarios', 'cart.json'), JSON.stringify(sub));
    const file = path.join(root, `${caller.scenario_id}.json`);
    fs.writeFileSync(file, JSON.stringify(caller));
    const loaded = loadScenario(validators, file, { projectRoot: root });
    if (loaded.failure) throw new Error(`load failed: ${JSON.stringify(loaded.failure.envelope)}`);
    return loaded.scenario;
  }

  const caller = (steps) => ({
    $schema_version: '2.2', scenario_id: 'shop', name: 'Shop', description: 'd', platform: 'android',
    app_package: 'com.example.shop', metadata: { app_version: 'debug', environment: 'ci' }, steps, assertions: [],
  });

  test('S11: the entry names the inner step that failed; app_expected is the calling scenario\'s', async () => {
    const scenario = load(caller([step('open_cart', 'run_scenario', { subscenario: 'cart' })]));
    const { ev, result } = await run(scenario, { elements: [[on('A'), on('B'), below('Cart')]] });
    // The inner step's id as the result records it in sub_steps_executed:
    // the loader prefixes every inner id with its call's (src/scenario/expand.js).
    const inner = result.steps_executed[0].sub_steps_executed.map((s) => s.step_id);
    expect(inner).toContain('open_cart.tap_cart');
    expect(ev.failures).toEqual([expect.objectContaining({ step_id: 'open_cart.tap_cart', assertion_id: null, target_state: 'off_screen' })]);
    expect(ev.app_expected).toBe('com.example.shop');
  });

  test('S12: a retried call keeps only the deciding attempt\'s entry', async () => {
    const sub = { ...CART, steps: CART.steps.slice(0, 2) };
    const scenario = load(caller([step('open_cart', 'run_scenario', { subscenario: 'cart', retry_policy: { max_attempts: 2, backoff_ms: 0 } })]), sub);
    // Attempt 1: nothing listed, tap_a fails. Attempt 2: A listed, B not.
    const { ev } = await run(scenario, { elements: (n) => (n === 1 ? [] : [on('A')]) });
    expect(ev.failures).toHaveLength(1);
    expect(ev.failures[0]).toMatchObject({ step_id: 'open_cart.tap_b', target_state: 'not_listed' });
  });

  test('S12: an attempt that passes after one that failed leaves no entry of the failed one', async () => {
    const sub = { ...CART, steps: CART.steps.slice(0, 2) };
    const scenario = load(caller([
      step('open_cart', 'run_scenario', { subscenario: 'cart', retry_policy: { max_attempts: 2, backoff_ms: 0 } }),
      tap('tap_z', 'Z'),
    ]), sub);
    const { ev } = await run(scenario, { elements: (n) => (n === 1 ? [] : [on('A'), on('B')]) });
    expect(ev.failures.map((f) => f.step_id)).toEqual(['tap_z']);
  });
  test('S12: an inner assertion that failed only in the attempt that did not decide the call leaves no entry', async () => {
    const sub = { ...CART, steps: CART.steps.slice(0, 2), assertions: [exists('a_ready', 'tap_a', 'Ready')] };
    const scenario = load(caller([
      step('open_cart', 'run_scenario', { subscenario: 'cart', retry_policy: { max_attempts: 2, backoff_ms: 0 } }),
      tap('tap_z', 'Z'),
    ]), sub);
    // Attempt 1: tap_a's look, then the assertion's (no "Ready"), then tap_b
    // finds no B. Attempt 2: everything is there.
    const { ev, result } = await run(scenario, { elements: (n) => (n <= 3 ? [on('A')] : [on('A'), on('B'), on('Ready')]) });
    expect(result.assertion_results.map((a) => [a.assertion_id, a.status])).toEqual([['open_cart.a_ready', 'passed']]);
    expect(ev.failures.map((f) => [f.step_id, f.assertion_id])).toEqual([['tap_z', null]]);
  });
});

describe('S13: a failed CLI-decided assertion adds an entry and no device call', () => {
  const scenario = sc(
    [step('login', 'press_back'), tap('tap_checkout', 'Checkout')],
    [exists('welcome_shown', 'login', 'Welcome')]
  );

  // The calls from the one after `login`'s press to the tap step's failure
  // screenshot.
  const segment = (bridge) => {
    const names = bridge.methods();
    return names.slice(names.indexOf('pressButton') + 1, names.lastIndexOf('screenshot') + 1);
  };

  test('two entries, each classified, and the same calls as without the feature', async () => {
    const withIt = await run(scenario, { methods: crashList([], []) });
    expect(withIt.ev.failures).toEqual([
      expect.objectContaining({ step_id: 'login', assertion_id: 'welcome_shown', by: 'glight', target_state: 'not_listed', timed_out: false }),
      expect.objectContaining({ step_id: 'tap_checkout', assertion_id: null, target_state: 'not_listed' }),
    ]);
    expect(withIt.ev.failures[0].elements).toEqual([{ text: 'Home', label: null, type: null, bounds: [0, 100, 200, 200] }]);
    fs.rmSync(path.join(workspaceDir(root), 'results'), { recursive: true, force: true });

    const without = await run(scenario);
    expect(segment(withIt.bridge)).toEqual(segment(without.bridge));
    // The assertion's own element read, then the tap's look and its failure
    // screenshot: nothing is read for the assertion's entry.
    expect(segment(withIt.bridge)).toEqual(['listElements', 'listElements', 'getScreenSize', 'screenshot']);
    expect(withIt.r.envelope).toEqual(without.r.envelope);
  });
});

describe('S14: assertions the CLI did not decide', () => {
  test('a pending Tier-2 assertion has no entry', async () => {
    const judged = { id: 'looks_right', after_step: 'tap_home', type: 'visual_state', description: 'the form is gone' };
    const { ev } = await run(sc([tap('tap_home', 'Home'), tap('tap_checkout', 'Checkout')], [judged]));
    expect(ev.failures.map((f) => [f.step_id, f.assertion_id])).toEqual([['tap_checkout', null]]);
  });

  test('a failed screenshot_match has an entry with target_state null and no extra element read', async () => {
    writePng(path.join(workspaceDir(root), 'screenshots', 'reference', 'demo', 'looks_same.png'), solidPng(20, 20, [255, 255, 255, 255]));
    const shot = { id: 'looks_same', after_step: 'tap_home', type: 'screenshot_match', description: 'd' };
    const scenario = sc([tap('tap_home', 'Home')], [shot]);
    const { ev, bridge, result } = await run(scenario, { screenshots: () => solidPng(20, 20, [0, 0, 0, 255]) });
    expect(result.assertion_results[0]).toMatchObject({ status: 'failed', judge: { by: 'reference_screenshot' } });
    expect(ev.failures).toEqual([expect.objectContaining({ step_id: 'tap_home', assertion_id: 'looks_same', target_state: null })]);
    // The only element read is the tap's own.
    expect(bridge.of('listElements')).toHaveLength(1);
  });
});

describe('S15: a step that read no elements reads them once after the stop', () => {
  test('launch_app fails', async () => {
    const { ev, bridge } = await run(sc([step('launch', 'launch_app')]), {
      elements: [[on('Home')]], methods: { restartApp: () => { throw new Error('no such app'); } },
    });
    expect(after(bridge, 'screenshot').sort()).toEqual(['getForegroundApp', 'getScreenSize', 'listElements'].sort());
    expect(ev.failures).toEqual([expect.objectContaining({
      step_id: 'launch', target_state: null, elements: [{ text: 'Home', label: null, type: null, bounds: [0, 100, 200, 200] }],
    })]);
    expect(ev.screen).toEqual(SCREEN);
  });
});

describe('the crash comparison', () => {
  const failing = sc([tap('tap_checkout', 'Checkout')]);

  test('S17: a new report naming the app is found and added to crashes', async () => {
    const { ev, result } = await run(failing, {
      methods: crashList([report('r1', 'com.example.app')], [report('r1', 'com.example.app'), report('r2', 'com.example.app')]),
    });
    expect(ev.crash).toBe('found');
    expect(result.crashes.map((c) => c.crash_id)).toEqual(['r2']);
    expect(result.crashes[0]).toMatchObject({ process: 'com.example.app', step_id: null });
    expect(validateResult(result)).toBe(true);
  });

  test('S18: the same report in both lists is none', async () => {
    const { ev, result } = await run(failing, { methods: crashList([report('r1', 'com.example.app')], [report('r1', 'com.example.app')]) });
    expect(ev.crash).toBe('none');
    expect(result.crashes || []).toEqual([]);
  });

  test.each([
    ['1: a new report naming another process', crashList([], [report('r2', 'system_server')])],
    ['2: the start read failed', crashList(() => { throw new Error('boom'); }, [report('r2', 'com.example.app')])],
    ['3: the end read failed', crashList([], () => { throw new Error('boom'); })],
    ['4: the list cannot be verified', crashList(() => { throw new CrashListUnverifiableError(); }, () => { throw new CrashListUnverifiableError(); })],
  ])('S19 case %s reads unknown', async (_name, methods) => {
    const { ev, result } = await run(failing, { methods });
    expect(ev.crash).toBe('unknown');
    expect(result.crashes || []).toEqual([]);
  });

  test('S19 case 1 on iOS: a Runner report whose text names another bundle id reads unknown', async () => {
    const other = IOS_REPORT.replace('"bundleID":"com.example.app"', '"bundleID":"com.other.flutterapp"');
    const { ev, result } = await run(failing, {
      platform: 'ios', methods: { ...crashList([], [report('r2', 'Runner')]), getCrash: () => other },
    });
    expect(ev.crash).toBe('unknown');
    expect(result.crashes || []).toEqual([]);
  });

  test('S19 case 5: a new report naming the app whose time has no time zone reads found', async () => {
    const { ev } = await run(failing, { methods: crashList([], [report('r2', 'com.example.app', '2027-01-01 10:00:00')]) });
    expect(ev.crash).toBe('found');
  });

  test('S19 case 2: a start read that timed out reads unknown and the end list is not read', async () => {
    const { ev, bridge } = await runHanging(failing, { methods: crashList(never, [report('r2', 'com.example.app')]) });
    expect(ev.crash).toBe('unknown');
    expect(bridge.of('listCrashes')).toHaveLength(1);
  });

  test('S32 (a): the same id with another position and time text is not new', async () => {
    const { ev } = await run(failing, {
      methods: crashList(
        [report('r0', 'x'), report('r1', 'com.example.app', '2027-01-01T10:00:00Z')],
        [report('r1', 'com.example.app', '2027-01-01 11:00:00 +0100'), report('r0', 'x')]
      ),
    });
    expect(ev.crash).toBe('none');
  });

  test('S32 (b): a report naming the app with no id is new, found, and not added to crashes', async () => {
    const { ev, result } = await run(failing, {
      methods: crashList([report('r1', 'x')], [report('r1', 'x'), { process: 'com.example.app', timestamp: '2027-01-01T10:00:00Z' }]),
    });
    expect(ev.crash).toBe('found');
    expect(result.crashes || []).toEqual([]);
  });
});

describe('S34, S35: an iOS report is the app\'s only by its own text', () => {
  const failing = sc([tap('tap_checkout', 'Checkout')]);
  const ios = (end, getCrash, platform = 'ios') => ({
    platform, methods: { ...crashList([report('r1', 'Runner')], [report('r1', 'Runner'), ...end]), getCrash },
  });

  test('S34: a Runner report whose header names the app is found, read once, its text never stored', async () => {
    const getCrash = jest.fn(() => IOS_REPORT);
    const { ev, result, bridge } = await run(failing, ios([report('r2', 'Runner')], getCrash));
    expect(ev.crash).toBe('found');
    expect(bridge.of('getCrash').map((c) => c.args)).toEqual([['r2']]);
    expect(result.crashes).toEqual([expect.objectContaining({ crash_id: 'r2', process: 'Runner', excerpt: null })]);
    const file = fs.readFileSync(path.join(workspaceDir(root), 'results', `${RUN_ID}.json`), 'utf8');
    expect(file).not.toContain('0B1C2D3E-4F50-6172-8394-A5B6C7D8E9F0');
    expect(file).not.toContain('slice_uuid');
  });

  test('S34: a report whose process is the app ID is found with no text read', async () => {
    const { ev, bridge } = await run(failing, ios([report('r2', 'com.example.app')], () => IOS_REPORT));
    expect(ev.crash).toBe('found');
    expect(bridge.of('getCrash')).toHaveLength(0);
  });

  test('S34: the app\'s report and a system one: found, only the app\'s added', async () => {
    const getCrash = ([id]) => (id === 'r2' ? IOS_REPORT : IOS_REPORT.replace('"bundleID":"com.example.app"', '"bundleID":"com.apple.springboard"'));
    const { ev, result } = await run(failing, ios([report('r3', 'SpringBoard'), report('r2', 'Runner')], getCrash));
    expect(ev.crash).toBe('found');
    expect(result.crashes.map((c) => c.crash_id)).toEqual(['r2']);
  });

  test('S35 case 1: a Runner report of another app reads unknown', async () => {
    const other = IOS_REPORT.replace('"bundleID":"com.example.app"', '"bundleID":"com.other.flutterapp"');
    const { ev, result } = await run(failing, ios([report('r2', 'Runner')], () => other));
    expect(ev.crash).toBe('unknown');
    expect(result.crashes || []).toEqual([]);
  });

  test('S35 case 6: two Runner reports, the first of another app: found, only the second added', async () => {
    const getCrash = ([id]) => (id === 'r3' ? IOS_REPORT : IOS_REPORT.replace('"bundleID":"com.example.app"', '"bundleID":"com.other.flutterapp"'));
    const { ev, result, bridge } = await run(failing, ios([report('r2', 'Runner'), report('r3', 'Runner')], getCrash));
    expect(ev.crash).toBe('found');
    expect(result.crashes.map((c) => c.crash_id)).toEqual(['r3']);
    expect(bridge.of('getCrash').map((c) => c.args[0])).toEqual(['r2', 'r3']);
  });

  test('S35 case 7: on Android a report\'s text is never read', async () => {
    const getCrash = jest.fn(() => IOS_REPORT);
    const { ev, bridge } = await run(failing, ios([report('r2', 'Runner')], getCrash, 'android'));
    expect(ev.crash).toBe('unknown');
    expect(bridge.of('getCrash')).toHaveLength(0);
  });
});

describe('S20: the start crash read cannot change a passing run', () => {
  const passing = sc([step('launch', 'launch_app'), tap('tap_home', 'Home')]);

  test('one listCrashes, right after the device lookup, and no other new call', async () => {
    const withIt = await run(passing, { methods: crashList([], []) });
    fs.rmSync(path.join(workspaceDir(root), 'results'), { recursive: true, force: true });
    const without = await run(passing);
    expect(withIt.bridge.methods().slice(0, 2)).toEqual(['getDeviceInfo', 'listCrashes']);
    expect(withIt.bridge.methods().filter((m) => m !== 'listCrashes')).toEqual(without.bridge.methods());
    expect(withIt.r.envelope).toEqual(without.r.envelope);
    expect(withIt.r.exitKind).toBe('ok');
  });

  test('a start read that throws leaves the envelope and exit code unchanged', async () => {
    const withIt = await run(passing, { methods: crashList(() => { throw new Error('engine gone'); }, []) });
    fs.rmSync(path.join(workspaceDir(root), 'results'), { recursive: true, force: true });
    const without = await run(passing);
    expect(withIt.r.exitKind).toBe('ok');
    expect(withIt.r.envelope).toEqual(without.r.envelope);
  });

  test('a start read that hangs is dropped at the limit, stretched by GLIGHT_TIMEOUT_SCALE', async () => {
    jest.useFakeTimers();
    let done = false;
    const p = run(passing, { methods: crashList(never, []), env: { GLIGHT_TIMEOUT_SCALE: '2' } }).finally(() => { done = true; });
    await jest.advanceTimersByTimeAsync(2 * CRASH_PROBE_TIMEOUT_MS - 1);
    expect(done).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    const { r } = await p;
    expect(r.exitKind).toBe('ok');
  });
});

describe('S21: evidence that cannot be read never changes the outcome', () => {
  const failing = sc([step('launch', 'launch_app')]);
  const broken = { restartApp: () => { throw new Error('no such app'); } };

  test('a screen read that throws and a foreground read that hangs: null facts, same envelope', async () => {
    const { r, ev, bridge } = await runHanging(failing, {
      methods: {
        ...broken,
        getScreenSize: () => { throw new Error('size gone'); },
        getForegroundApp: never,
        listElements: () => { throw new Error('elements gone'); },
      },
    });
    expect(ev).toMatchObject({ screen: null, app_in_front: null, app_expected: 'com.example.app', crash: 'unknown' });
    expect(ev.failures[0].elements).toBeNull();
    // After the foreground read timed out nothing more is read.
    expect(after(bridge, 'getForegroundApp')).toEqual([]);
    fs.rmSync(path.join(workspaceDir(root), 'results'), { recursive: true, force: true });
    jest.useRealTimers();
    const plain = await run(failing, { methods: broken });
    expect(r.exitKind).toBe('test_failed');
    expect(exitCodeFor(r.exitKind)).toBe(EXIT.TEST_FAILED);
    expect(r.envelope).toEqual(plain.r.envelope);
  });

  test('a screen read, a foreground read and an element read that all reject', async () => {
    const { r, ev } = await run(failing, {
      methods: {
        ...broken,
        getScreenSize: () => { throw new Error('size gone'); },
        getForegroundApp: () => { throw new Error('front gone'); },
        listElements: () => { throw new Error('elements gone'); },
      },
    });
    expect(ev).toMatchObject({ screen: null, app_in_front: null, app_expected: 'com.example.app', crash: 'unknown' });
    expect(ev.failures[0].elements).toBeNull();
    expect(r.exitKind).toBe('test_failed');
  });
});

describe('S22: nothing more is read after an engine timeout', () => {
  test('a tap the engine timed out on', async () => {
    const { r, ev, bridge } = await run(sc([tap('tap_checkout', 'Checkout')]), {
      elements: [[on('Checkout')]],
      methods: { ...crashList([], []), tap: () => { throw callTimeoutError('mobile_click_on_screen_at_coordinates', 60000); } },
    });
    expect(ev).toMatchObject({ screen: null, app_in_front: null, crash: 'unknown' });
    expect(ev.failures).toEqual([expect.objectContaining({ step_id: 'tap_checkout', timed_out: true })]);
    // The step's own failure screenshot is the only call after the timeout.
    expect(after(bridge, 'tap')).toEqual(['screenshot']);
    expect(r.exitKind).toBe('timeout');
  });
});
