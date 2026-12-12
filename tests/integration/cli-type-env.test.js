'use strict';

// `glight type --env NAME` through the REAL bin (#535). A refusal is made
// before any device is connected: it needs none, and the engine is never
// started, so a missing variable reads as one, not as a device failure.
// LOG_FILE is mobile-mcp's own setting (it logs there as well as to stderr),
// so the file's absence shows the engine never ran.

const os = require('os');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const CLI = path.join(REPO_ROOT, 'bin', 'glight.js');

let cwd;
const engineLog = () => path.join(path.dirname(cwd), `${path.basename(cwd)}-engine.log`);
beforeEach(() => {
  cwd = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'glight-type-env-')));
  fs.mkdirSync(path.join(cwd, '.git')); // stops workspace discovery here
});
afterEach(() => {
  fs.rmSync(cwd, { recursive: true, force: true });
  fs.rmSync(engineLog(), { force: true });
});

function runCli(args, extraEnv = {}) {
  const env = { ...process.env, GLIGHT_TELEMETRY: '0', MOBILEMCP_DISABLE_TELEMETRY: '1', LOG_FILE: engineLog(), ...extraEnv };
  delete env.GLIGHT_TEST_UNSET_SECRET;
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8', env, timeout: 30000 });
  const lines = (r.stdout || '').trim().split('\n').filter(Boolean);
  expect(lines).toHaveLength(1);
  return { status: r.status, envelope: JSON.parse(lines[0]), stdout: r.stdout, stderr: r.stderr };
}

test.each([
  ['an unset variable', ['type', '--env', 'GLIGHT_TEST_UNSET_SECRET'], {}, 'GLIGHT_TEST_UNSET_SECRET'],
  ['an empty variable', ['type', '--env', 'GLIGHT_TEST_EMPTY_SECRET'], { GLIGHT_TEST_EMPTY_SECRET: '' }, 'GLIGHT_TEST_EMPTY_SECRET'],
  ['text and --env together', ['type', 'hello', '--env', 'GLIGHT_TEST_SECRET'], { GLIGHT_TEST_SECRET: 'hunter2' }, '--env'],
  ['neither text nor --env', ['type'], {}, '--env'],
])('%s fails invalid_input (exit 3) before connecting a device', (_n, args, env, named) => {
  const r = runCli(args, env);
  expect(r.status).toBe(3);
  expect(r.envelope.ok).toBe(false);
  expect(r.envelope.error.kind).toBe('invalid_input');
  expect(r.envelope.error.message).toContain(named);
  expect(r.stdout + r.stderr).not.toContain('hunter2');
  expect(fs.readdirSync(cwd)).toEqual(['.git']);
  expect(fs.existsSync(engineLog())).toBe(false);
});
