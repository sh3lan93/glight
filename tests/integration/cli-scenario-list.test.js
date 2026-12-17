'use strict';

// `glight scenario list` (#539) through the real CLI (`node bin/glight.js`):
// one read-only envelope, exit 0 even when an entry is invalid, `--match`
// narrowing with `total` kept, a blank `--match` refused invalid_input, and
// no workspace failing environment like every workspace verb.

const os = require('os');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const CLI = path.join(REPO_ROOT, 'bin', 'glight.js');
const { SCHEMA_VERSION } = require('../../src/output/envelope');

function runCli(args, cwd) {
  const res = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8', env: process.env });
  return { status: res.status, stdout: res.stdout || '', stderr: res.stderr || '' };
}

const SUB = {
  $schema_version: '2.2',
  subscenario_id: 'login',
  steps: [{ id: 'tap_sign_in', action: 'tap', target: 'Sign in', description: 'Open' }],
  assertions: [{ id: 'shown', after_step: 'tap_sign_in', type: 'element_exists', description: 'x', element_description: 'Welcome' }],
};

const CHECKOUT = {
  $schema_version: '2.2',
  scenario_id: 'checkout',
  name: 'Guest checkout',
  description: 'Buys one item as a guest',
  platform: 'cross-platform',
  app_package: 'com.example.app',
  metadata: { app_version: '1.0.0', environment: 'ci' },
  tags: ['payments'],
  steps: [
    { id: 'launch', action: 'launch_app', description: 'Launch' },
    { id: 'sign_in', action: 'run_scenario', subscenario: 'login', description: 'Sign in' },
    { id: 'tap_pay', action: 'tap', target: 'Pay now', description: 'Pay' },
  ],
  assertions: [{ id: 'paid', after_step: 'tap_pay', type: 'element_exists', description: 'x', element_description: 'Thanks' }],
};

let dir;
beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'glight-scncli-')));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

const workspace = () => {
  const scenarios = path.join(dir, '.glight', 'scenarios');
  const subs = path.join(dir, '.glight', 'subscenarios');
  fs.mkdirSync(scenarios, { recursive: true });
  fs.mkdirSync(subs, { recursive: true });
  fs.writeFileSync(path.join(dir, '.glight', 'config.json'), '{}');
  fs.writeFileSync(path.join(subs, 'login.json'), JSON.stringify(SUB));
  fs.writeFileSync(path.join(scenarios, 'checkout.json'), JSON.stringify(CHECKOUT));
  fs.writeFileSync(path.join(scenarios, 'broken.json'), '{ nope');
  return scenarios;
};

describe('glight scenario list', () => {
  test('lists a valid and an invalid scenario without their steps, exit 0', () => {
    const scenarios = workspace();
    const r = runCli(['scenario', 'list'], dir);
    expect(r.status).toBe(0);
    expect(JSON.parse(r.stdout)).toEqual({
      ok: true,
      data: {
        scenarios: [
          {
            id: 'broken',
            file: path.join(scenarios, 'broken.json'),
            valid: false,
            error: { message: expect.stringMatching(/^file is not valid JSON/), hint: 'Fix the JSON syntax and try again.' },
          },
          {
            id: 'checkout',
            file: path.join(scenarios, 'checkout.json'),
            valid: true,
            name: 'Guest checkout',
            description: 'Buys one item as a guest',
            tags: ['payments'],
            targets: ['Pay now'],
            subscenarios: ['login'],
            assertions: 1,
          },
        ],
        total: 2,
      },
      schema_version: SCHEMA_VERSION,
    });
  });

  test('--match narrows the list case-insensitively and keeps total', () => {
    workspace();
    const r = runCli(['scenario', 'list', '--match', 'PAY NOW'], dir);
    expect(r.status).toBe(0);
    const { data } = JSON.parse(r.stdout);
    expect(data.scenarios.map((s) => s.id)).toEqual(['checkout']);
    expect(data.total).toBe(2);
  });

  test.each([[''], ['   ']])('a blank --match (%j) -> invalid_input (exit 3)', (text) => {
    workspace();
    const r = runCli(['scenario', 'list', '--match', text], dir);
    expect(r.status).toBe(3);
    const env = JSON.parse(r.stdout);
    expect(env.ok).toBe(false);
    expect(env.error.kind).toBe('invalid_input');
    expect(env.hint).toMatch(/--match/);
  });

  test('no scenarios/ directory -> an empty list', () => {
    fs.rmSync(workspace(), { recursive: true });
    const r = runCli(['scenario', 'list'], dir);
    expect(r.status).toBe(0);
    expect(JSON.parse(r.stdout).data).toEqual({ scenarios: [], total: 0 });
  });

  test('no workspace -> environment (exit 5)', () => {
    const r = runCli(['scenario', 'list'], dir);
    expect(r.status).toBe(5);
    expect(JSON.parse(r.stdout).error.kind).toBe('environment');
  });

  test('a linked scenarios/ directory -> environment (exit 5)', () => {
    const scenarios = workspace();
    fs.rmSync(scenarios, { recursive: true });
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-scncli-out-'));
    try {
      fs.symlinkSync(outside, scenarios);
      const r = runCli(['scenario', 'list'], dir);
      expect(r.status).toBe(5);
      const env = JSON.parse(r.stdout);
      expect(env.error.kind).toBe('environment');
      expect(r.stdout).not.toContain(outside);
    } finally {
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });
});
