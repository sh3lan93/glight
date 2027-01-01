'use strict';

// `glight validate` returns `data.sha256` (#620): the same hash `glight run`
// records as `executor.scenario_sha256` for the same file — the file's own
// bytes when it reaches no subscenario, else the combined hash that covers
// every subscenario it reaches (combinedSha256 in src/scenario/load.js).
// Failures carry no sha256.

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { handleValidate } = require('../../../src/cli');
const { createValidators } = require('../../../src/scenario/validator');
const { prepareScenario } = require('../../../src/run/prepare');

const validators = createValidators();

let root;
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'glight-validate-sha-')));
  fs.mkdirSync(path.join(root, '.glight', 'subscenarios'), { recursive: true });
  fs.mkdirSync(path.join(root, '.glight', 'scenarios'), { recursive: true });
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const step = (id, action, extra = {}) => ({ id, action, description: id, ...extra });

const scenario = (steps, assertions = []) => ({
  $schema_version: '2.2',
  scenario_id: 'checkout',
  name: 'Checkout',
  description: 'd',
  platform: 'android',
  app_package: 'com.example.app',
  metadata: { app_version: 'debug', environment: 'ci' },
  steps,
  assertions,
});

const sub = (id, steps) => ({ $schema_version: '2.2', subscenario_id: id, steps, assertions: [] });

const bytesHash = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

function write(rel, doc) {
  const file = path.join(root, rel);
  fs.writeFileSync(file, JSON.stringify(doc, null, 2));
  return file;
}
const writeSub = (doc) => write(path.join('.glight', 'subscenarios', `${doc.subscenario_id}.json`), doc);
const validate = (file, opts) => handleValidate({ validators, projectRoot: root, env: {} }, file, opts);
const runHash = (file) => {
  const loaded = prepareScenario({ validators, projectRoot: root, file });
  expect(loaded.failure).toBeUndefined();
  return loaded.sha256;
};

describe('S22: a scenario with no subscenario call', () => {
  test('data.sha256 is the file bytes hash and what a run records', () => {
    const file = write('.glight/scenarios/checkout.json', scenario([step('tap_pay', 'tap', { target: 'Pay' })]));
    const { envelope, exitKind } = validate(file);
    expect(exitKind).toBe('ok');
    expect(envelope.data.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(envelope.data.sha256).toBe(bytesHash(file));
    expect(envelope.data.sha256).toBe(runHash(file));
    expect(envelope.data).toEqual({ valid: true, env_missing: [], sha256: bytesHash(file) });
  });
});

describe('S23: the hash covers the subscenarios a scenario reaches', () => {
  test('combined hash; changes with a reached subscenario, not with an unreached one', () => {
    writeSub(sub('otp', [step('type_code', 'tap', { target: 'Code' })]));
    writeSub(sub('login', [step('tap_sign_in', 'tap', { target: 'Sign in' }), step('call_otp', 'run_scenario', { subscenario: 'otp' })]));
    writeSub(sub('unrelated', [step('tap_x', 'tap', { target: 'X' })]));
    const file = write('.glight/scenarios/checkout.json', scenario([step('sign_in', 'run_scenario', { subscenario: 'login' })]));

    const first = validate(file).envelope.data.sha256;
    expect(first).toBe(runHash(file));
    expect(first).not.toBe(bytesHash(file));

    writeSub(sub('otp', [step('type_code', 'tap', { target: 'Code field' })]));
    const second = validate(file).envelope.data.sha256;
    expect(second).not.toBe(first);
    expect(second).toBe(runHash(file));

    writeSub(sub('unrelated', [step('tap_x', 'tap', { target: 'Y' })]));
    const third = validate(file).envelope.data.sha256;
    expect(third).toBe(second);
  });
});

describe('S24: a subscenario file', () => {
  test('without a call: its own bytes hash', () => {
    const file = writeSub(sub('otp', [step('type_code', 'tap', { target: 'Code' })]));
    const { envelope } = validate(file);
    expect(envelope.data).toEqual({ valid: true, kind: 'subscenario', env_missing: [], sha256: bytesHash(file) });
  });

  test('with a call: the combined hash', () => {
    writeSub(sub('otp', [step('type_code', 'tap', { target: 'Code' })]));
    const file = writeSub(sub('login', [step('call_otp', 'run_scenario', { subscenario: 'otp' })]));
    const { envelope } = validate(file);
    expect(envelope.data.kind).toBe('subscenario');
    expect(envelope.data.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(envelope.data.sha256).not.toBe(bytesHash(file));
  });
});

describe('S25: the other envelopes are unchanged', () => {
  test('an invalid file carries no sha256', () => {
    const file = write('bad.json', scenario([{ action: 'tap', target: 'Pay', description: 'x' }]));
    const { envelope, exitKind } = validate(file);
    expect(exitKind).toBe('invalid_input');
    expect(envelope.data).not.toHaveProperty('sha256');
  });

  test('a --strict failure carries no sha256', () => {
    const file = write('strict.json', scenario([step('wipe', 'clear_app_data', { target_package: 'com.example.app' })]));
    const { envelope, exitKind } = validate(file, { strict: true });
    expect(exitKind).toBe('invalid_input');
    expect(envelope.data).not.toHaveProperty('sha256');
  });

  test('--expanded: sha256 beside the expanded document, which is unchanged', () => {
    writeSub(sub('login', [step('tap_sign_in', 'tap', { target: 'Sign in' })]));
    const file = write('.glight/scenarios/checkout.json', scenario([step('sign_in', 'run_scenario', { subscenario: 'login' })]));
    const plain = validate(file).envelope.data;
    const { envelope } = validate(file, { expanded: true });
    expect(envelope.data.sha256).toBe(plain.sha256);
    expect(envelope.data.scenario.steps[0].sub_steps.map((s) => s.id)).toEqual(['sign_in.tap_sign_in']);
    expect(envelope.data.scenario).not.toHaveProperty('sha256');
  });
});
