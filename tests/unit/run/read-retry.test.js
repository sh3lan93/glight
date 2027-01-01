'use strict';

// A retried screen read in `glight run` (#637): the step, or the assertion,
// that read it records one `read_retried` adjustment. Driven through the real
// runner and a real DeviceBridge over a scripted engine.

const fs = require('fs');
const os = require('os');
const path = require('path');

const { createCliAjv } = require('../../../src/schemas/cli-ajv');
const { createValidators } = require('../../../src/scenario/validator');
const { loadScenario } = require('../../../src/scenario/load');
const { ResultStore } = require('../../../src/result/store');
const { finalizeRun } = require('../../../src/cli');
const { handleSuite } = require('../../../src/run/suite/handle');
const { DeviceBridge } = require('../../../src/device/bridge');
const { READ_RETRIED_MESSAGE } = require('../../../src/run/read-retries');
const { replay } = require('../../helpers/replay');
const { makeFakeClock } = require('../../helpers/fake-bridge');

const RUN_ID = 'run_20270102_120000';
const APP = 'com.example.app';
const BROKEN = 'Command failed: mobilecli dump ui --device emulator-5554\n'
  + 'failed to get view tree dump: failed to run uiautomator dump: exit status 255';
const CONFIG_FIXTURE = path.join(__dirname, '..', '..', 'fixtures', 'config.json');
const validators = createValidators(createCliAjv);

let root;
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'glight-read-retry-')));
  fs.mkdirSync(path.join(root, '.glight', 'subscenarios'), { recursive: true });
  fs.copyFileSync(CONFIG_FIXTURE, path.join(root, '.glight', 'config.json'));
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const item = (text) => ({ text, type: 'Button', bounds: [0, 0, 100, 50] });
const SCREEN = [item('Email'), item('Submit'), item('Home')];

// A scripted engine and the real bridge over it. `fails(n)` says whether the
// n-th json element read fails; `screen(n)` what the n-th read lists;
// `throws` names tools that fail.
function device({ fails = () => false, screen = () => SCREEN, engine = 'mobilecli', throws = {} } = {}) {
  const calls = [];
  let reads = 0;
  const call = async (tool, args) => {
    calls.push({ tool, args });
    if (throws[tool]) throw new Error(throws[tool]);
    switch (tool) {
      case 'mobile_list_available_devices':
        return { devices: [{ id: 'emulator-5554', name: 'Pixel', platform: 'android', type: 'emulator', state: 'online', version: '16' }] };
      case 'mobile_list_elements_on_screen':
        reads += 1;
        if (fails(reads)) throw new Error(BROKEN);
        return screen(reads);
      case 'mobile_get_screen_size':
        return { width: 1280, height: 2856 };
      case 'mobile_get_foreground_app':
        return `Foreground app: Example (${APP})`;
      case 'mobile_list_crashes':
        return [];
      default:
        return 'ok';
    }
  };
  const bridge = new DeviceBridge({ call, engine, sleep: async () => {} });
  const of = (tool) => calls.filter((c) => c.tool === tool);
  return { bridge, of };
}

const step = (id, action, extra = {}) => ({ id, action, description: id, ...extra });
const tap = (id, target, extra = {}) => step(id, 'tap', { target, ...extra });
const exists = (id, after, target) => ({ id, after_step: after, type: 'element_exists', description: 'd', element_description: target });

function scenario(steps, assertions = [], extra = {}) {
  return {
    $schema_version: '2.2',
    scenario_id: 'checkout',
    name: 'Checkout',
    description: 'd',
    platform: 'android',
    app_package: APP,
    metadata: { app_version: 'debug', environment: 'ci' },
    steps,
    assertions,
    ...extra,
  };
}

function load(doc, subscenario) {
  if (subscenario) {
    fs.writeFileSync(path.join(root, '.glight', 'subscenarios', `${subscenario.subscenario_id}.json`), JSON.stringify(subscenario));
  }
  const file = path.join(root, `${doc.scenario_id}.json`);
  fs.writeFileSync(file, JSON.stringify(doc));
  const loaded = loadScenario(validators, file, { projectRoot: root });
  if (loaded.failure) throw new Error(`load failed: ${JSON.stringify(loaded.failure.envelope)}`);
  return { scenario: loaded.scenario, file, sha256: loaded.sha256, warnings: loaded.warnings };
}

const deps = (bridge, clock = makeFakeClock()) => ({
  bridge,
  resultStoreFactory: (args) => new ResultStore(args),
  memoryStoreFactory: null,
  projectRoot: root,
  finalizeRun,
  clock,
  env: {},
});

async function run(d, doc, { subscenario, clock } = {}) {
  const loaded = load(doc, subscenario);
  const r = await replay(deps(d.bridge, clock), {
    scenario: loaded.scenario, runId: RUN_ID, file: loaded.file, sha256: loaded.sha256, deviceId: 'emulator-5554',
  });
  const result = JSON.parse(fs.readFileSync(path.join(root, '.glight', 'results', `${RUN_ID}.json`), 'utf8'));
  return { ...r, result, retried: (result.adjustments || []).filter((a) => a.kind === 'read_retried') };
}

const entry = (step_id, assertion_id = null) => ({
  step_id, assertion_id, kind: 'read_retried', message: READ_RETRIED_MESSAGE, by: 'glight',
});

const LAUNCH_AND_TAP = () => scenario([step('open', 'launch_app'), tap('go', 'Submit')]);
const everyStepsFirstRead = (n) => n % 2 === 1;

describe('S9: a step that reads after it acts does not act again', () => {
  test('launch and tap are each sent once, on the first attempt, and the run passes', async () => {
    const d = device({ fails: everyStepsFirstRead });
    const r = await run(d, LAUNCH_AND_TAP());
    expect(r.exitKind).toBe('ok');
    expect(r.result.steps_executed.map((s) => [s.step_id, s.status, s.retry_count])).toEqual([['open', 'passed', 0], ['go', 'passed', 0]]);
    expect(d.of('mobile_launch_app')).toHaveLength(1);
    expect(d.of('mobile_click_on_screen_at_coordinates')).toHaveLength(1);
    expect(r.retried).toEqual([entry('open'), entry('go')]);
  });

  test('without the retry (the legacy engine has none) the same reads fail the run', async () => {
    const r = await run(device({ fails: everyStepsFirstRead, engine: 'legacy' }), LAUNCH_AND_TAP());
    expect(r.exitKind).toBe('test_failed');
  });
});

describe('S10: the read retry does not use a step\'s retry policy', () => {
  test('attempts 1, no retried adjustment, no backoff', async () => {
    const clock = makeFakeClock();
    const slept = jest.spyOn(clock, 'sleep');
    const r = await run(
      device({ fails: (n) => n === 1 }),
      scenario([tap('go', 'Submit', { on_failure: 'retry', retry_policy: { max_attempts: 3, backoff_ms: 12345 } })]),
      { clock }
    );
    expect(r.result.steps_executed[0]).toMatchObject({ status: 'passed', retry_count: 0 });
    expect(r.result.adjustments).toEqual([entry('go')]);
    expect(slept).not.toHaveBeenCalled();
  });
});

describe('S15: a green run says that a read was retried', () => {
  test('one entry on the step, by glight; the run stays passed', async () => {
    const r = await run(device({ fails: (n) => n === 1 }), scenario([tap('go', 'Submit')]));
    expect(r.exitKind).toBe('ok');
    expect(r.result.status).toBe('passed');
    expect(r.result.adjustments).toEqual([entry('go')]);
    expect(r.envelope.data.adjustments).toMatchObject({ total: 1, read_retried: 1 });
  });

  test('two retried reads in one step are one entry', async () => {
    const d = device({ fails: (n) => n === 1 || n === 3, screen: (n) => (n < 4 ? SCREEN : [item('Late')]) });
    const r = await run(d, scenario([step('open', 'wait_for_element', {
      target: 'Late', wait_config: { type: 'element_visible', timeout_ms: 5000 },
    })]));
    expect(d.of('mobile_list_elements_on_screen')).toHaveLength(4);
    expect(r.retried).toEqual([entry('open')]);
  });

  test('on the assertion when an assertion\'s read was retried', async () => {
    const r = await run(
      device({ fails: (n) => n === 2 }),
      scenario([tap('go', 'Submit')], [exists('home', 'go', 'Home')])
    );
    expect(r.exitKind).toBe('ok');
    expect(r.result.adjustments).toEqual([entry('go', 'home')]);
  });

  test('on a failed assertion too', async () => {
    const r = await run(
      device({ fails: (n) => n === 2 }),
      scenario([tap('go', 'Submit')], [exists('nope', 'go', 'Missing')])
    );
    expect(r.exitKind).toBe('test_failed');
    expect(r.retried).toEqual([entry('go', 'nope')]);
  });

  test('a read retried in an earlier, failed attempt of a step that later passed is recorded once', async () => {
    // Attempt 1: read 1 fails, read 2 lists no target. Attempt 2: read 3 lists it.
    const r = await run(
      device({ fails: (n) => n === 1, screen: (n) => (n < 3 ? [item('Home')] : SCREEN) }),
      scenario([tap('go', 'Submit', { retry_policy: { max_attempts: 2, backoff_ms: 1 } })])
    );
    expect(r.result.steps_executed[0]).toMatchObject({ status: 'passed', retry_count: 1 });
    expect(r.retried).toEqual([entry('go')]);
  });

  test('a failed step whose read was retried records it', async () => {
    const r = await run(device({ fails: (n) => n === 1 }), scenario([tap('go', 'Missing')]));
    expect(r.exitKind).toBe('test_failed');
    expect(r.retried).toEqual([entry('go')]);
  });

  test('a failed run where only the evidence read was retried records none', async () => {
    const d = device({ fails: (n) => n === 1, throws: { mobile_launch_app: 'no such app' } });
    const r = await run(d, scenario([step('open', 'launch_app')]));
    expect(r.exitKind).toBe('test_failed');
    expect(d.of('mobile_list_elements_on_screen')).toHaveLength(2);
    expect(r.result.failure_evidence.failures[0].elements).not.toBeNull();
    expect(r.retried).toEqual([]);
  });

  describe('inside a retried subscenario call', () => {
    const login = {
      $schema_version: '2.2',
      subscenario_id: 'login',
      steps: [tap('email', 'Email'), tap('submit', 'Submit')],
      assertions: [],
    };
    const caller = () => scenario([step('sign_in', 'run_scenario', {
      subscenario: 'login', retry_policy: { max_attempts: 2, backoff_ms: 1 },
    })]);
    // Attempt 1 fails at `submit`: reads 1 to 3 are email (twice when read 1
    // fails) and submit, and no Submit is listed until attempt 2.
    const noSubmitUntil = (first) => (n) => (n < first ? [item('Email')] : SCREEN);

    test('both attempts retried: one entry', async () => {
      const r = await run(device({ fails: (n) => n === 1 || n === 4, screen: noSubmitUntil(4) }), caller(), { subscenario: login });
      expect(r.exitKind).toBe('ok');
      expect(r.retried).toEqual([entry('sign_in.email')]);
    });

    test('only the deciding attempt\'s entry is kept', async () => {
      const r = await run(device({ fails: (n) => n === 1, screen: noSubmitUntil(4) }), caller(), { subscenario: login });
      expect(r.exitKind).toBe('ok');
      expect(r.retried).toEqual([]);
    });
  });
});

describe('S4: a device that is really gone fails the step as it did', () => {
  test('the same step status and error message, with no adjustment', async () => {
    const gone = async (engine) => {
      fs.rmSync(path.join(root, '.glight', 'results'), { recursive: true, force: true });
      const r = await run(device({ fails: () => true, engine }), scenario([tap('go', 'Submit')]));
      const [s] = r.result.steps_executed;
      return { exitKind: r.exitKind, status: s.status, error: s.error_message, adjustments: r.result.adjustments };
    };
    const without = await gone('legacy');
    const withRetry = await gone('mobilecli');
    expect(without.error).toBe(BROKEN);
    expect(withRetry).toEqual(without);
    expect(withRetry.adjustments || []).toEqual([]);
  });
});

describe('S13: glight run and glight suite get the retry', () => {
  test('a suite over two scenarios passes, each recording its own, and leaves no listener behind', async () => {
    const d = device({ fails: (n) => n % 2 === 1 });
    const selected = ['first', 'second'].map((id) => {
      const loaded = load(scenario([tap('go', 'Submit')], [], { scenario_id: id }));
      return { scenario: loaded.scenario, file: loaded.file, sha256: loaded.sha256 };
    });
    const r = await handleSuite(
      { ...deps(d.bridge), now: () => new Date(Date.UTC(2027, 0, 2, 10)), loadConfig: () => null },
      { selected, deviceId: null, device: { platform: 'android' } }
    );
    expect(r.exitKind).toBe('ok');
    expect(r.envelope.data.scenarios.map((s) => [s.status, s.adjustments])).toEqual([['passed', 1], ['passed', 1]]);
    expect(d.of('mobile_list_elements_on_screen')).toHaveLength(4);
    expect(d.bridge._readRetriedListeners.size).toBe(0);
  });
});
