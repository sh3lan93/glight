'use strict';

// What validate lists as read from the environment is what glight run reads
// (#535). `envNamesRead` (src/scenario/references.js) walks the document's
// variable-reading texts to fill `data.env_missing`; the runner substitutes
// `${env.NAME}` wherever it substitutes `${name}` (src/run/variables.js,
// src/run/tree.js childScope). Two walks that must agree: a field the runner
// substitutes but the enumeration misses is a secret validate never reports
// missing, and a malformed reference there is typed as written.
//
// The fixture puts a distinct `${env.S_<n>}` in every location the runner
// substitutes: a precondition, a step's target and value, a sub-step, a call's
// `with`, a subscenario input's `default` (one level and two levels down),
// a step and an assertion inside a call, and a root assertion. It is loaded
// by the real loader and run through the real runner on a fake bridge with an
// environment that records each name read. The names read must be every
// sentinel, and exactly envNamesRead of the loaded document.

const fs = require('fs');
const os = require('os');
const path = require('path');

const { createValidators } = require('../../src/scenario/validator');
const { loadScenario } = require('../../src/scenario/load');
const { envNamesRead } = require('../../src/scenario/references');
const { ResultStore } = require('../../src/result/store');
const { MemoryStore } = require('../../src/memory/store');
const { finalizeRun } = require('../../src/cli');
const { replay } = require('../helpers/replay');
const { makeFakeBridge, makeFakeClock, el } = require('../helpers/fake-bridge');

const CONFIG_FIXTURE = path.join(__dirname, '..', 'fixtures', 'config.platform-aware.json');
const VALUE = 'Go';
const validators = createValidators();

const step = (id, action, extra = {}) => ({ id, action, description: id, ...extra });

const INNER = {
  $schema_version: '2.2',
  subscenario_id: 'inner',
  inputs: { deep: { type: 'string', default: '${env.S_DEEP_DEFAULT}' } },
  steps: [step('tap_deep', 'tap', { target: '${deep}' })],
  assertions: [],
};

const OUTER = {
  $schema_version: '2.2',
  subscenario_id: 'outer',
  inputs: {
    given: { type: 'string' },
    fallback: { type: 'string', default: '${env.S_DEFAULT}' },
    // Given by the call, so the runner never reads this default.
    overridden: { type: 'string', default: '${env.S_OVERRIDDEN_DEFAULT}' },
  },
  steps: [
    step('type_given', 'type', { value: '${given}' }),
    step('tap_fallback', 'tap', { target: '${fallback}' }),
    step('type_overridden', 'type', { value: '${overridden}' }),
    step('tap_inner_env', 'tap', { target: '${env.S_CALL_STEP}' }),
    step('nested', 'run_scenario', { subscenario: 'inner' }),
  ],
  assertions: [
    {
      id: 'inner_text', after_step: 'tap_inner_env', type: 'element_text', description: 'd',
      element_description: VALUE, expected_value: '${env.S_CALL_ASSERTION}',
    },
  ],
};

const SCENARIO = {
  $schema_version: '2.2',
  scenario_id: 'env_coverage',
  name: 'Env coverage',
  description: 'd',
  platform: 'android',
  app_package: 'com.example.app',
  metadata: { app_version: 'debug', environment: 'ci' },
  preconditions: { device_actions: [{ action: 'set_orientation', value: '${env.S_PRECONDITION}' }] },
  steps: [
    step('tap_target', 'tap', { target: '${env.S_TARGET}' }),
    step('type_value', 'type', { value: '${env.S_VALUE}' }),
    step('parent', 'tap', {
      target: VALUE,
      sub_steps: [step('child', 'type', { value: '${env.S_SUB_STEP}' })],
    }),
    step('call', 'run_scenario', {
      subscenario: 'outer',
      with: { given: '${env.S_WITH}', overridden: 'literal' },
    }),
  ],
  assertions: [
    {
      id: 'root_text', after_step: 'type_value', type: 'element_text', description: 'd',
      element_description: VALUE, expected_value: '${env.S_ASSERTION}',
    },
  ],
};

const SENTINELS = [
  'S_ASSERTION', 'S_CALL_ASSERTION', 'S_CALL_STEP', 'S_DEEP_DEFAULT', 'S_DEFAULT',
  'S_PRECONDITION', 'S_SUB_STEP', 'S_TARGET', 'S_VALUE', 'S_WITH',
];

// An environment holding every sentinel (and the overridden default's name),
// recording each name read: `${env.NAME}` reads through ownValue, so a getter
// on an own property sees it.
function recordingEnv() {
  const read = new Set();
  const env = {};
  for (const name of [...SENTINELS, 'S_OVERRIDDEN_DEFAULT']) {
    Object.defineProperty(env, name, {
      enumerable: true,
      get() {
        read.add(name);
        return VALUE;
      },
    });
  }
  return { env, read };
}

let root;
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'glight-env-coverage-')));
  fs.mkdirSync(path.join(root, '.glight', 'subscenarios'), { recursive: true });
  fs.copyFileSync(CONFIG_FIXTURE, path.join(root, '.glight', 'config.json'));
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

test('validate lists exactly the environment names glight run reads', async () => {
  const subs = path.join(root, '.glight', 'subscenarios');
  fs.writeFileSync(path.join(subs, 'outer.json'), JSON.stringify(OUTER));
  fs.writeFileSync(path.join(subs, 'inner.json'), JSON.stringify(INNER));
  const file = path.join(root, 'env_coverage.json');
  fs.writeFileSync(file, JSON.stringify(SCENARIO));
  const loaded = loadScenario(validators, file, { projectRoot: root });
  if (loaded.failure) throw new Error(`load failed: ${JSON.stringify(loaded.failure.envelope)}`);

  const { env, read } = recordingEnv();
  const r = await replay(
    {
      bridge: makeFakeBridge({ elements: [[el(VALUE)]] }),
      env,
      resultStoreFactory: (args) => new ResultStore(args),
      memoryStoreFactory: (args) => new MemoryStore(args),
      projectRoot: root,
      finalizeRun,
      clock: makeFakeClock(),
    },
    { scenario: loaded.scenario, runId: 'run_20261213_120000', file, sha256: loaded.sha256, deviceId: null },
  );
  // Every step ran, so every location was substituted.
  expect(r.exitKind).toBe('ok');

  const runRead = [...read].sort();
  expect(runRead).toEqual(SENTINELS);
  expect(envNamesRead(loaded.scenario)).toEqual(runRead);
});
