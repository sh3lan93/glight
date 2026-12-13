'use strict';

// #535: a step's value reaches the engine as an argument, and the engine logs
// every call's arguments, so a `${env.NAME}` in an open_url step's deep link
// would land in daemon.log. This runs such a step through the real runner, the
// real DeviceBridge and the real createCall (the SDK client and the engine-log
// pipe) against a fixture engine that logs in the pinned mobile-mcp's shapes,
// and reads the log file the engine's stderr went to.

const fs = require('fs');
const os = require('os');
const path = require('path');

const { createCall } = require('../../src/device/mobile-mcp-client');
const { DeviceBridge } = require('../../src/device/bridge');
const { handleRun } = require('../../src/run/handle');
const { ResultStore } = require('../../src/result/store');
const { MemoryStore } = require('../../src/memory/store');
const { finalizeRun } = require('../../src/cli');
const { makeFakeClock } = require('../helpers/fake-bridge');

jest.setTimeout(30000);

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const FIXTURE = path.join(REPO_ROOT, 'tests', 'fixtures', 'mcp-fixture-server.js');
const CONFIG_FIXTURE = path.join(REPO_ROOT, 'tests', 'fixtures', 'config.platform-aware.json');
const SECRET = 'hunter2-deep-link-token';

const SCENARIO = {
  $schema_version: '2.1',
  scenario_id: 'open_url_secret',
  description: 'open a deep link that carries a token',
  app_package: 'com.example.app',
  platform: 'android',
  steps: [
    { id: 'open_link', action: 'open_url', description: 'open the login link', value: 'myapp://login?token=${env.GLIGHT_TEST_LINK_TOKEN}' },
  ],
  assertions: [],
};

let root;
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'glight-englog-run-')));
  fs.mkdirSync(path.join(root, '.glight'), { recursive: true });
  fs.copyFileSync(CONFIG_FIXTURE, path.join(root, '.glight', 'config.json'));
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

async function runWithEngine(mode) {
  const logFile = path.join(root, 'daemon.log');
  const fd = fs.openSync(logFile, 'a');
  const { call, close } = await createCall({ device: 'emulator-5554', server: { command: process.execPath, args: [FIXTURE, mode] }, stderr: fd });
  let r;
  try {
    r = await handleRun(
      {
        bridge: new DeviceBridge({ call }),
        env: { GLIGHT_TEST_LINK_TOKEN: SECRET },
        resultStoreFactory: (args) => new ResultStore(args),
        memoryStoreFactory: (args) => new MemoryStore(args),
        projectRoot: root,
        finalizeRun,
        clock: makeFakeClock(),
      },
      { scenario: SCENARIO, runId: 'run_20261213_120000', file: path.join(root, 's.json'), sha256: 'x', deviceId: null, device: null }
    );
  } finally {
    await close();
    fs.closeSync(fd);
  }
  return { r, log: fs.readFileSync(logFile, 'utf8') };
}

test('an open_url step reading ${env.NAME} leaves no secret in the engine log', async () => {
  const { r, log } = await runWithEngine('engine-echo');
  expect(r.exitKind).toBe('ok');
  // The engine did log the call: the guard is not passing on an empty log.
  expect(log).toContain('Invoking mobile_open_url with args: {"url":"***","device":"emulator-5554"}\n');
  expect(log).toContain('=> Opened URL: ***\n');
  expect(log).not.toContain(SECRET);
});

test('a failed open_url call leaves no secret in the engine log', async () => {
  const { r, log } = await runWithEngine('engine-echo-fail');
  expect(r.exitKind).not.toBe('ok');
  expect(log).toContain('Invoking mobile_open_url with args: {"url":"***","device":"emulator-5554"}\n');
  expect(log).toMatch(/Tool 'Open an http:\/\/ or https:\/\/ URL[^']*' failed: \*\*\*\n/);
  expect(log).not.toContain(SECRET);
});
