'use strict';

// `${env.NAME}` secrets are masked everywhere a run writes them (#535): the
// result file, the `glight run` envelope (and so --human), the JUnit and HTML
// reports and the run history. Redaction is value-based, so the value is
// masked wherever it went: a failing tap's target, an assertion's expected
// text, a `with` value a subscenario reads as `${password}`, and a captured
// screen text that happens to contain it. Driven through handleRun on a fake
// bridge, on the document the real loader builds.

const fs = require('fs');
const os = require('os');
const path = require('path');

const { render } = require('../../../src/output/envelope');
const { renderRunHuman } = require('../../../src/output/run-human');
const { createValidators } = require('../../../src/scenario/validator');
const { loadScenario } = require('../../../src/scenario/load');
const { ResultStore } = require('../../../src/result/store');
const { MemoryStore } = require('../../../src/memory/store');
const { finalizeRun } = require('../../../src/cli');
const { toJUnit } = require('../../../src/result/junit');
const { toHtml } = require('../../../src/result/html');
const { replay } = require('../../helpers/replay');
const { makeFakeBridge, makeFakeClock, el } = require('../../helpers/fake-bridge');

const RUN_ID = 'run_20261213_120000';
const SECRET = 'Hunter2-s3cret';
const CONFIG_FIXTURE = path.join(__dirname, '..', '..', 'fixtures', 'config.json');
const validators = createValidators();

let root;
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'glight-run-secrets-')));
  fs.mkdirSync(path.join(root, '.glight', 'subscenarios'), { recursive: true });
  fs.copyFileSync(CONFIG_FIXTURE, path.join(root, '.glight', 'config.json'));
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const step = (id, action, extra = {}) => ({ id, action, description: id, ...extra });

const LOGIN = {
  $schema_version: '2.2',
  subscenario_id: 'login',
  inputs: { password: { type: 'string' } },
  steps: [step('type_password', 'type', { value: '${password}' })],
  assertions: [],
};

const SCENARIO = {
  $schema_version: '2.2',
  scenario_id: 'secret_login',
  name: 'Secret login',
  description: 'd',
  platform: 'android',
  app_package: 'com.example.app',
  metadata: { app_version: 'debug', environment: 'ci' },
  variables: { greeting: { type: 'string', description: 'the greeting on screen' } },
  steps: [
    // The screen shows the secret before anything has read it.
    step('read_greeting', 'capture_value', { target: 'Welcome', capture_to: 'greeting' }),
    step('sign_in', 'run_scenario', { subscenario: 'login', with: { password: '${env.APP_PASS}' } }),
    // No element is named the secret: the tap fails, echoing its target.
    step('tap_secret', 'tap', { target: '${env.APP_PASS}' }),
  ],
  assertions: [
    {
      id: 'shows_secret', after_step: 'sign_in', type: 'element_text', description: 'd',
      element_description: 'Welcome', expected_value: '${env.APP_PASS}',
    },
  ],
};

function load() {
  fs.writeFileSync(path.join(root, '.glight', 'subscenarios', 'login.json'), JSON.stringify(LOGIN));
  const file = path.join(root, 'secret_login.json');
  fs.writeFileSync(file, JSON.stringify(SCENARIO));
  const loaded = loadScenario(validators, file, { projectRoot: root });
  if (loaded.failure) throw new Error(`load failed: ${JSON.stringify(loaded.failure.envelope)}`);
  return { scenario: loaded.scenario, file, sha256: loaded.sha256 };
}

async function run(env) {
  const { scenario, file, sha256 } = load();
  // The first screen (what capture_value reads) shows the secret; later ones
  // do not, so the tap on it finds nothing.
  const bridge = makeFakeBridge({ elements: (n) => [el(n === 1 ? `Welcome ${SECRET}` : 'Welcome back')] });
  const r = await replay(
    {
      bridge,
      env,
      resultStoreFactory: (args) => new ResultStore(args),
      memoryStoreFactory: (args) => new MemoryStore(args),
      projectRoot: root,
      finalizeRun,
      clock: makeFakeClock(),
    },
    {
      scenario, runId: RUN_ID, file, sha256, deviceId: null,
      junitPath: path.join(root, 'junit.xml'), htmlPath: path.join(root, 'report.html'),
    }
  );
  return { r, bridge };
}

const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8');

test('the secret reaches the device but no written output', async () => {
  const { r, bridge } = await run({ APP_PASS: SECRET });

  // The value is used: the subscenario typed it.
  expect(bridge.of('type').map((c) => c.args[0])).toEqual([SECRET]);
  expect(r.exitKind).toBe('test_failed');

  const outputs = {
    result: read('.glight', 'results', `${RUN_ID}.json`),
    envelope: render(r.envelope),
    // What `glight run --human` prints (src/cli.js renderHuman).
    human: renderRunHuman(r.envelope),
    junit: read('junit.xml'),
    html: read('report.html'),
    history: read('.glight', 'memory', 'run-history.md'),
  };
  for (const [name, text] of Object.entries(outputs)) {
    expect([name, text.includes(SECRET)]).toEqual([name, false]);
  }
  for (const name of ['result', 'envelope', 'human', 'junit', 'html']) {
    expect([name, outputs[name].includes('***')]).toEqual([name, true]);
  }

  const result = JSON.parse(outputs.result);
  const byId = Object.fromEntries(result.steps_executed.map((s) => [s.step_id, s]));
  expect(byId.tap_secret.error_message).toContain('***');
  expect(result.captured_variables.greeting).toBe('Welcome ***');
  expect(result.assertion_results[0].expected).toBe('***');
  expect(r.envelope.data.failures.some((f) => f.includes('***'))).toBe(true);
});

test.each([['unset', {}], ['empty', { APP_PASS: '' }]])('an %s variable fails the step that reads it, naming it', async (_l, env) => {
  const { r, bridge } = await run(env);
  expect(r.exitKind).toBe('test_failed');
  expect(bridge.of('type')).toEqual([]);
  const result = JSON.parse(read('.glight', 'results', `${RUN_ID}.json`));
  const signIn = result.steps_executed.find((s) => s.step_id === 'sign_in');
  expect(signIn.status).toBe('failed');
  expect(signIn.error_message).toContain('"APP_PASS"');
  expect(r.envelope.data.failed_step).toBe('sign_in');
});

// #617 S22: an adjustment message glight run writes is masked like every
// other output: a tap on `${env.USER_EMAIL}` matching 2 elements records a
// first_of_many whose message names the target.
test('S22: a first_of_many on a secret target: the secret is in no output, the masked form is', async () => {
  const EMAIL = 'qa.user@example.test';
  const file = path.join(root, 'email.json');
  fs.writeFileSync(file, JSON.stringify({
    $schema_version: '2.1', scenario_id: 'email_tap', name: 'n', description: 'd', platform: 'android',
    app_package: 'com.example.app', metadata: { app_version: 'debug', environment: 'ci' },
    steps: [step('tap_email', 'tap', { target: '${env.USER_EMAIL}' })],
    assertions: [],
  }));
  const loaded = loadScenario(validators, file, { projectRoot: root });
  const runId = 'run_20261213_120001';
  const r = await replay(
    {
      bridge: makeFakeBridge({ elements: [[el(EMAIL), el(EMAIL)]] }),
      env: { USER_EMAIL: EMAIL },
      resultStoreFactory: (args) => new ResultStore(args),
      memoryStoreFactory: (args) => new MemoryStore(args),
      projectRoot: root,
      finalizeRun,
      clock: makeFakeClock(),
    },
    {
      scenario: loaded.scenario, runId, file, sha256: loaded.sha256, deviceId: null,
      junitPath: path.join(root, 'junit.xml'), htmlPath: path.join(root, 'report.html'),
    }
  );
  expect(r.exitKind).toBe('ok');
  const result = JSON.parse(read('.glight', 'results', `${runId}.json`));
  expect(result.adjustments).toEqual([expect.objectContaining({
    step_id: 'tap_email', kind: 'first_of_many', message: 'target "***" matched 2 elements; used the first',
  })]);
  const outputs = {
    result: read('.glight', 'results', `${runId}.json`),
    envelope: render(r.envelope),
    hint: r.envelope.hint,
    human: renderRunHuman(r.envelope, { adjustments: r.adjustments }),
    junit: read('junit.xml'),
    html: read('report.html'),
  };
  expect(outputs.hint).toContain('1 adjustment was recorded (1 first_of_many)');
  for (const [name, text] of Object.entries(outputs)) {
    expect([name, text.includes(EMAIL)]).toEqual([name, false]);
  }
  expect(outputs.human).toContain('first_of_many on step tap_email: target "***" matched 2 elements; used the first');
  expect(outputs.junit).toContain('first_of_many on step tap_email: target "***" matched 2 elements; used the first');
  expect(outputs.html).toContain('adjustment (first_of_many)</span>: target &quot;***&quot; matched 2 elements; used the first');
});

// #618 S23: the failure evidence keeps the failing step's element list, and a
// value read through `${env.NAME}` that the screen shows is masked there by
// the store's own redact, like every other field: it is in no output.
test('S23: a secret shown in the failing step\'s element list is in no output', async () => {
  const PASSWORD = 'Sh0p-pa55word';
  const file = path.join(root, 'shop_login.json');
  fs.writeFileSync(file, JSON.stringify({
    $schema_version: '2.1', scenario_id: 'shop_login', name: 'n', description: 'd', platform: 'android',
    app_package: 'com.example.app', metadata: { app_version: 'debug', environment: 'ci' },
    steps: [
      step('type_password', 'type', { value: '${env.SHOP_PASSWORD}' }),
      step('tap_checkout', 'tap', { target: 'Checkout' }),
    ],
    assertions: [],
  }));
  const loaded = loadScenario(validators, file, { projectRoot: root });
  const runId = 'run_20261213_120002';
  const bridge = makeFakeBridge({ elements: [[el(PASSWORD), el('Sign in')]] });
  const r = await replay(
    {
      bridge,
      env: { SHOP_PASSWORD: PASSWORD },
      resultStoreFactory: (args) => new ResultStore(args),
      memoryStoreFactory: (args) => new MemoryStore(args),
      projectRoot: root,
      finalizeRun,
      clock: makeFakeClock(),
    },
    {
      scenario: loaded.scenario, runId, file, sha256: loaded.sha256, deviceId: null,
      junitPath: path.join(root, 'junit.xml'), htmlPath: path.join(root, 'report.html'),
    }
  );
  expect(r.exitKind).toBe('test_failed');
  expect(bridge.of('type').map((c) => c.args[0])).toEqual([PASSWORD]);
  const resultText = read('.glight', 'results', `${runId}.json`);
  const result = JSON.parse(resultText);
  // The list is there, masked: the evidence was written, not dropped.
  expect(result.failure_evidence.failures[0]).toMatchObject({ step_id: 'tap_checkout', target_state: 'not_listed' });
  expect(result.failure_evidence.failures[0].elements.map((e) => e.text)).toEqual(['***', 'Sign in']);
  const outputs = {
    result: resultText,
    envelope: render(r.envelope),
    junit: read('junit.xml'),
    html: read('report.html'),
    toJUnit: toJUnit([result]).xml,
    toHtml: toHtml([result]).html,
  };
  for (const [name, text] of Object.entries(outputs)) {
    expect([name, text.includes(PASSWORD)]).toEqual([name, false]);
  }
});
