'use strict';

// `glight validate` and `${env.NAME}` (#535): a malformed reference is a
// validation error, in a scenario and a subscenario, at the root scope too;
// an unset name is listed in data.env_missing and never fails validate.

const fs = require('fs');
const os = require('os');
const path = require('path');

const { handleValidate } = require('../../src/cli');
const { createValidators } = require('../../src/scenario/validator');

const validators = createValidators();

let root;
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'glight-validate-env-')));
  fs.mkdirSync(path.join(root, '.glight', 'subscenarios'), { recursive: true });
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const step = (id, action, extra = {}) => ({ id, action, description: id, ...extra });

const scenario = (steps, assertions = []) => ({
  $schema_version: '2.2',
  scenario_id: 'login_env',
  name: 'Login',
  description: 'd',
  platform: 'android',
  app_package: 'com.example.app',
  metadata: { app_version: 'debug', environment: 'ci' },
  steps,
  assertions,
});

const login = (steps) => ({
  $schema_version: '2.2',
  subscenario_id: 'login',
  inputs: { password: { type: 'string' } },
  steps,
  assertions: [],
});

function writeSub(doc) {
  const file = path.join(root, '.glight', 'subscenarios', 'login.json');
  fs.writeFileSync(file, JSON.stringify(doc));
  return file;
}

function validate(doc, env = {}, file = path.join(root, 'login_env.json')) {
  if (doc) fs.writeFileSync(file, JSON.stringify(doc));
  return handleValidate({ validators, projectRoot: root, env }, file);
}

describe('malformed ${env.} references fail validate', () => {
  test.each([
    ['a step target', scenario([step('t', 'tap', { target: '${env.A-B}' })])],
    ['a step value', scenario([step('t', 'type', { value: '${env.}' })])],
    ['an assertion field', scenario([step('t', 'tap', { target: 'Go' })], [
      { id: 'a', after_step: 't', type: 'element_text', description: 'd', element_description: 'Go', expected_value: '${env.1X}' },
    ])],
    ['a call\'s with value', scenario([step('c', 'run_scenario', { subscenario: 'login', with: { password: '${env.PASS' } })])],
  ])('in %s', (_label, doc) => {
    writeSub(login([step('type_pw', 'type', { value: '${password}' })]));
    const { envelope, exitKind } = validate(doc);
    expect(exitKind).toBe('invalid_input');
    expect(envelope.ok).toBe(false);
    expect(envelope.data.valid).toBe(false);
    expect(envelope.data.errors.join('\n')).toMatch(/is not a valid environment reference/);
  });

  test('in a subscenario validated on its own (its root scope)', () => {
    const file = writeSub(login([step('type_pw', 'type', { value: '${env.bad-name}' })]));
    const { envelope, exitKind } = validate(null, {}, file);
    expect(exitKind).toBe('invalid_input');
    expect(envelope.data.errors[0]).toMatch(/^steps\[0\]\.value: /);
  });

  test('in a subscenario a scenario calls', () => {
    writeSub(login([step('type_pw', 'type', { value: '${env.}' })]));
    const { envelope, exitKind } = validate(scenario([step('c', 'run_scenario', { subscenario: 'login', with: { password: 'x' } })]));
    expect(exitKind).toBe('invalid_input');
    expect(JSON.stringify(envelope)).toMatch(/not a valid environment reference/);
  });

  test('${ENV.X} is not ours: it validates as literal text', () => {
    const { exitKind, envelope } = validate(scenario([step('t', 'tap', { target: '${ENV.X}' })]));
    expect(exitKind).toBe('ok');
    expect(envelope.data.env_missing).toEqual([]);
  });
});

describe('data.env_missing', () => {
  test('lists the unset names the document reads, sorted, once; validate still passes', () => {
    writeSub(login([step('type_pw', 'type', { value: '${password}' }), step('t2', 'tap', { target: '${env.INNER}' })]));
    const doc = scenario([
      step('c', 'run_scenario', { subscenario: 'login', with: { password: '${env.PASS}' } }),
      step('t', 'tap', { target: '${env.SET} ${env.PASS}' }),
      step('e', 'tap', { target: '${env.EMPTY}' }),
    ]);
    const { envelope, exitKind } = validate(doc, { SET: 'yes', EMPTY: '' });
    expect(exitKind).toBe('ok');
    expect(envelope.data.valid).toBe(true);
    expect(envelope.data.env_missing).toEqual(['EMPTY', 'INNER', 'PASS']);
  });

  test('is an empty array when every name is set, or none is read', () => {
    expect(validate(scenario([step('t', 'tap', { target: '${env.SET}' })]), { SET: 'v' }).envelope.data.env_missing).toEqual([]);
    expect(validate(scenario([step('t', 'tap', { target: 'Go' })])).envelope.data.env_missing).toEqual([]);
  });

  test('never carries a value', () => {
    const { envelope } = validate(scenario([step('t', 'tap', { target: '${env.SET}' })]), { SET: 'top-secret-value' });
    expect(JSON.stringify(envelope)).not.toContain('top-secret-value');
  });
});
