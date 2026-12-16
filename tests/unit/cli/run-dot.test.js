'use strict';

// `glight run .` (#588): an alias of `glight suite` with no paths, through the
// suite's own handler. Same envelope, data, exit code, --human render and
// merged reports as the suite on the same workspace, from any directory;
// `--run-id` with `.` is refused before any device work.

const fs = require('fs');
const os = require('os');
const path = require('path');

const { buildProgram } = require('../../../src/cli');
const { exitCodeFor } = require('../../../src/output/envelope');
const { SUITE_DATA_KEYS } = require('../../../src/run/suite/summary');
const { renderSuiteHuman } = require('../../../src/output/suite-human');
const { makeFakeBridge, makeFakeClock, homeElements } = require('../../helpers/fake-bridge');

const ENV_KEYS = ['GLIGHT_RUN_ID', 'GLIGHT_LOG_DIR', 'GLIGHT_LOG_LEVEL'];

let saved;
let root;
beforeEach(() => {
  saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  for (const k of ENV_KEYS) delete process.env[k];
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-run-dot-'));
  fs.mkdirSync(path.join(root, '.glight'));
  fs.writeFileSync(path.join(root, '.glight', 'config.json'), '{}');
});
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  fs.rmSync(root, { recursive: true, force: true });
});

function scenario(id, { target = 'More' } = {}) {
  return {
    $schema_version: '2.1',
    scenario_id: id,
    name: id,
    description: 'd',
    platform: 'android',
    app_package: 'com.example.app',
    mode: 'platform-agnostic',
    metadata: { app_version: 'debug', environment: 'ci' },
    steps: [
      { id: 'launch', action: 'launch_app', description: 'Launch' },
      { id: 'tap_more', action: 'tap', description: 'Tap', target },
    ],
    assertions: [],
  };
}

function write(rel, sc) {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(sc));
  return file;
}

// Discovery from `cwd`, the way run() finds the workspace (no projectRoot).
async function cli(cwd, args) {
  const emitted = [];
  const factory = jest.fn(async () => ({ bridge: makeFakeBridge({ elements: [homeElements()] }), close: async () => {} }));
  await buildProgram({ cwd, deviceBridgeFactory: factory, emit: (r) => emitted.push(r), clock: makeFakeClock(), platform: 'darwin' })
    .parseAsync(['node', 'glight', ...args]);
  expect(emitted).toHaveLength(1);
  return { r: emitted[0], factory };
}

// What differs between two runs of the same suite: run ids, result paths and
// the reports' own paths. Everything else must be equal.
function comparable(r) {
  const { envelope } = r;
  const data = envelope.data && {
    ...envelope.data,
    duration_seconds: typeof envelope.data.duration_seconds,
    junit_path: null,
    scenarios: envelope.data.scenarios.map(({ run_id: _runId, result_path: _resultPath, ...rest }) => rest),
  };
  return { ...envelope, data, exitKind: r.exitKind, runOutcome: r.runOutcome, renderHuman: r.renderHuman };
}

describe('glight run . — the suite with no paths', () => {
  beforeEach(() => {
    write('.glight/scenarios/a_pass.json', scenario('a_pass'));
    write('.glight/scenarios/b_fail.json', scenario('b_fail', { target: 'Definitely Not On Screen' }));
  });

  test('from a subdirectory, returns what `glight suite` returns: envelope, data, exit code, --human render', async () => {
    const sub = path.join(root, 'app', 'src');
    fs.mkdirSync(sub, { recursive: true });
    const viaRun = await cli(sub, ['run', '.']);
    const viaSuite = await cli(sub, ['suite']);

    expect(viaRun.factory).toHaveBeenCalledTimes(1);
    expect(viaRun.r.exitKind).toBe('test_failed');
    expect(exitCodeFor(viaRun.r.exitKind)).toBe(6);
    expect(Object.keys(viaRun.r.envelope.data)).toEqual([...SUITE_DATA_KEYS]);
    expect(viaRun.r.renderHuman).toBe(renderSuiteHuman);
    expect(viaRun.r.envelope.data.scenarios.map((s) => [s.scenario_id, s.file, s.status])).toEqual([
      ['a_pass', path.join('.glight', 'scenarios', 'a_pass.json'), 'passed'],
      ['b_fail', path.join('.glight', 'scenarios', 'b_fail.json'), 'failed'],
    ]);
    expect(comparable(viaRun.r)).toEqual(comparable(viaSuite.r));
  });

  test('--junit writes the merged report, one <testsuite> per scenario', async () => {
    const junit = path.join(root, 'all.xml');
    const { r } = await cli(root, ['run', '.', '--junit', junit]);
    expect(r.envelope.data.junit_path).toBe(junit);
    expect(fs.readFileSync(junit, 'utf8').match(/<testsuite /g)).toHaveLength(2);
  });

  test('--run-id is refused invalid_input before any device work, ahead of the other option checks', async () => {
    const { r, factory } = await cli(root, ['run', '.', '--run-id', 'run_20261216_120000', '--junit', path.join(root, 'nope', 'r.xml')]);
    expect(r.exitKind).toBe('invalid_input');
    expect(exitCodeFor(r.exitKind)).toBe(3);
    expect(r.envelope.error.message).toMatch(/--run-id/);
    expect(r.envelope.hint).toMatch(/own run id/);
    expect(factory).not.toHaveBeenCalled();
    expect(fs.existsSync(path.join(root, '.glight', 'results'))).toBe(false);
  });

  test('`./` is a path, not the alias: refused as a directory is for `glight run`', async () => {
    const { r, factory } = await cli(root, ['run', './']);
    expect(r.envelope.ok).toBe(false);
    expect(r.envelope.data && r.envelope.data.totals).toBeUndefined();
    expect(factory).not.toHaveBeenCalled();
  });
});
