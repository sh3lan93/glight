'use strict';

const { e2eBootstrap, bootstrapWorkspace, BOOTSTRAPS, INIT_AGENT } = require('../../../sample-app/scripts/lib/bootstrap');

const CONFIG = '/tmp/glight-e2e-x/.glight/config.json';

// A stand-in for createGlight's `run`: records every call, answers `data`.
function fakeRun(data) {
  const calls = [];
  const run = async (args) => {
    calls.push(args);
    return data;
  };
  return { run, calls };
}

const initData = (workspace) => ({ agent: 'claude', changes: [], workspace });

describe('e2eBootstrap', () => {
  test('defaults to setup when E2E_BOOTSTRAP is unset or blank', () => {
    expect(e2eBootstrap({})).toBe('setup');
    expect(e2eBootstrap({ E2E_BOOTSTRAP: '  ' })).toBe('setup');
    expect(e2eBootstrap(undefined)).toBe('setup');
  });

  test('accepts setup and init', () => {
    expect(BOOTSTRAPS).toEqual(['setup', 'init']);
    expect(e2eBootstrap({ E2E_BOOTSTRAP: 'init' })).toBe('init');
    expect(e2eBootstrap({ E2E_BOOTSTRAP: ' setup ' })).toBe('setup');
  });

  test('rejects an unknown bootstrap loudly, naming the valid ones', () => {
    expect(() => e2eBootstrap({ E2E_BOOTSTRAP: 'migrate' })).toThrow(/E2E_BOOTSTRAP=migrate.*setup, init/);
  });
});

describe('bootstrapWorkspace', () => {
  test('setup runs `glight setup` and nothing else', async () => {
    const { run, calls } = fakeRun({});
    await bootstrapWorkspace(run, 'setup', { configFile: CONFIG });
    expect(calls).toEqual([['setup']]);
  });

  test('init runs `glight init` with an explicit agent (CI has nothing to detect)', async () => {
    const { run, calls } = fakeRun(initData({ ok: true, created: ['/tmp/glight-e2e-x/.glight', CONFIG], upgraded: [] }));
    await bootstrapWorkspace(run, 'init', { configFile: CONFIG });
    expect(INIT_AGENT).toBe('claude');
    expect(calls).toEqual([['init', '--agent', 'claude']]);
  });

  test('init never runs setup', async () => {
    const { run, calls } = fakeRun(initData({ ok: true, created: [CONFIG], upgraded: [] }));
    await bootstrapWorkspace(run, 'init', { configFile: CONFIG });
    expect(calls.some((args) => args[0] === 'setup')).toBe(false);
  });

  test('init fails when init refused the workspace (it still exits 0)', async () => {
    const { run } = fakeRun(
      initData({ ok: false, kind: 'environment', message: 'a 1.x workspace is here', hint: 'run glight migrate' })
    );
    await expect(bootstrapWorkspace(run, 'init', { configFile: CONFIG })).rejects.toThrow(
      /did not create the workspace.*environment: a 1\.x workspace is here.*glight migrate/
    );
  });

  test('init fails when the envelope has no data.workspace (an install predating #572)', async () => {
    const { run } = fakeRun({ agent: 'claude', changes: [] });
    await expect(bootstrapWorkspace(run, 'init', { configFile: CONFIG })).rejects.toThrow(/no data\.workspace/);
  });

  test('init fails when the workspace config.json is not among the created paths', async () => {
    const { run } = fakeRun(initData({ ok: true, created: ['/tmp/glight-e2e-x/.glight/scenarios'], upgraded: [] }));
    await expect(bootstrapWorkspace(run, 'init', { configFile: CONFIG })).rejects.toThrow(
      /did not create .*\.glight\/config\.json/
    );
  });

  test('init fails when created is missing', async () => {
    const { run } = fakeRun(initData({ ok: true, upgraded: [] }));
    await expect(bootstrapWorkspace(run, 'init', { configFile: CONFIG })).rejects.toThrow(/config\.json/);
  });

  test('init needs the expected config path', async () => {
    const { run } = fakeRun(initData({ ok: true, created: [CONFIG] }));
    await expect(bootstrapWorkspace(run, 'init', {})).rejects.toThrow(/configFile/);
  });

  test('an unknown bootstrap is an error, not a silent setup', async () => {
    const { run, calls } = fakeRun({});
    await expect(bootstrapWorkspace(run, 'migrate', { configFile: CONFIG })).rejects.toThrow(/migrate/);
    expect(calls).toEqual([]);
  });
});
