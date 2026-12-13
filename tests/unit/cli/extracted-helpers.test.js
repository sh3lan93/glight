'use strict';

// loadScenario and finalizeRun are the halves of `validate` and
// `result finalize` that `glight run` shares (#278). The handlers' own tests
// in tests/unit/cli.test.js pin the envelopes; these pin the helpers' shape.

const fs = require('fs');
const os = require('os');
const path = require('path');

const { finalizeRun } = require('../../../src/cli');
const { loadScenario } = require('../../../src/scenario/load');
const { ScenarioValidator } = require('../../../src/scenario/validator');
const { ResultStore } = require('../../../src/result/store');

const validator = new ScenarioValidator({
  schemaPath: path.resolve(__dirname, '../../../src/schemas/scenario_schema.json'),
});

function scenario(extraSteps = []) {
  return {
    $schema_version: '2.1',
    scenario_id: 'login_smoke',
    name: 'Login smoke',
    description: 'Verifies the user can reach the login screen.',
    platform: 'cross-platform',
    app_package: 'com.example.app',
    metadata: { app_version: 'staging-latest', environment: 'staging' },
    steps: [{ id: 'launch', action: 'launch_app', description: 'Launch the app' }, ...extraSteps],
    assertions: [],
  };
}
const WIPE = { id: 'wipe', action: 'clear_app_data', target_package: 'com.example.app', description: 'Clear' };

function writeTmp(contents) {
  const p = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'glight-load-')), 's.json');
  fs.writeFileSync(p, contents);
  return p;
}

describe('loadScenario', () => {
  test('a clean scenario -> the parsed scenario, no warnings, no hint', () => {
    const r = loadScenario({ scenario: validator }, writeTmp(JSON.stringify(scenario())), { projectRoot: os.tmpdir() });
    expect(r.failure).toBeUndefined();
    expect(r.scenario.scenario_id).toBe('login_smoke');
    expect(r.warnings).toEqual([]);
    expect(r.hint).toBeNull();
  });

  test('a replay warning is returned with its hint when not strict', () => {
    const r = loadScenario({ scenario: validator }, writeTmp(JSON.stringify(scenario([WIPE]))), { projectRoot: os.tmpdir() });
    expect(r.failure).toBeUndefined();
    expect(r.warnings.map((w) => w.code)).toContain('unsupported_action');
    expect(typeof r.hint).toBe('string');
  });

  test('strict + a blocking finding -> invalid_input failure', () => {
    const r = loadScenario({ scenario: validator }, writeTmp(JSON.stringify(scenario([WIPE]))), { strict: true, projectRoot: os.tmpdir() });
    expect(r.scenario).toBeUndefined();
    expect(r.failure.exitKind).toBe('invalid_input');
    expect(r.failure.envelope.data.valid).toBe(false);
  });

  // One hash site (#275): the sha is over the bytes read, so a file with a
  // trailing newline and non-ASCII text hashes as `sha256sum` would.
  test.each([
    ['clean', scenario()],
    ['with warnings', scenario([WIPE])],
  ])('returns the SHA-256 of the raw bytes (%s)', (_name, doc) => {
    const text = `${JSON.stringify({ ...doc, description: 'Café ✓' }, null, 2)}\n`;
    const file = writeTmp(text);
    const r = loadScenario({ scenario: validator }, file, { projectRoot: os.tmpdir() });
    const expected = require('crypto').createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    expect(r.sha256).toBe(expected);
    expect(r.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  test('unreadable file, bad JSON and schema-invalid are invalid_input failures', () => {
    for (const file of [
      path.join(os.tmpdir(), 'glight-definitely-missing', 'x.json'),
      writeTmp('{ nope'),
      writeTmp(JSON.stringify({ scenario_id: 'x' })),
    ]) {
      const r = loadScenario({ scenario: validator }, file, { projectRoot: os.tmpdir() });
      expect(r.failure.exitKind).toBe('invalid_input');
      expect(r.failure.envelope.ok).toBe(false);
    }
  });
});

describe('finalizeRun', () => {
  function deps(memoryStoreFactory) {
    const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-fin-'));
    const resultStoreFactory = (o) => new ResultStore(o);
    return { resultStoreFactory, memoryStoreFactory, projectRoot };
  }

  test('finalizes the run and returns the result, store and hints', () => {
    const d = deps();
    const runId = 'run_20261110_120000';
    d.resultStoreFactory({ runId, scenarioId: 'login_smoke', projectRoot: d.projectRoot })
      .addStep({ step_id: 'launch', status: 'pass' });
    const { result, store, hints } = finalizeRun(d, { runId, scenarioId: 'login_smoke', metadata: {} });
    expect(result.run_id).toBe(runId);
    expect(result.status).toBe('passed');
    expect(fs.existsSync(store.file)).toBe(true);
    expect(hints).toEqual([]);
  });

  test('records the run into memory and folds a memory failure into hints', () => {
    const recorded = [];
    const ok = deps(() => ({ recordRun: (r) => recorded.push(r.run_id), warnings: [] }));
    finalizeRun(ok, { runId: 'run_a', scenarioId: 's', metadata: {} });
    expect(recorded).toEqual(['run_a']);

    const broken = deps(() => ({ recordRun: () => { throw new Error('disk full'); }, warnings: ['mem warn'] }));
    const { hints } = finalizeRun(broken, { runId: 'run_b', scenarioId: 's', metadata: {} });
    expect(hints).toEqual(['run-history not updated: disk full', 'mem warn']);
  });

  // #537: retention reads the config through the injected reader. A read that
  // fails never fails finalize, and is never read as "retention not set": it
  // is a hint naming retention and the error.
  test('a config read that throws leaves finalize ok, with the error as a retention hint', () => {
    const d = { ...deps(), loadConfig: () => { throw new Error('config.json is a symbolic link'); } };
    const runId = 'run_20261110_130000';
    const { result, store, hints } = finalizeRun(d, { runId, scenarioId: 's', metadata: {} });
    expect(result.run_id).toBe(runId);
    expect(fs.existsSync(store.file)).toBe(true);
    expect(hints).toEqual(['results retention skipped: config.json is a symbolic link']);
  });

  // #537 (PR #543 review): the run being finalized is ranked with the other
  // runs of its scenario by the start time its id names. Re-finalizing an
  // older run never deletes a newer one; it is itself never deleted.
  describe('results retention, through the real finalize path', () => {
    const OLDER = 'run_20261201_100000';
    const NEWER = 'run_20261202_100000';
    const shot = (root, runId) => path.join(root, '.glight', 'screenshots', 'login_smoke', runId, 'step_a.png');
    const resultOf = (root, runId) => path.join(root, '.glight', 'results', `${runId}.json`);

    // A finalized run of login_smoke with a screenshot, written with
    // retention off (so writing it prunes nothing).
    function finalizedRun(d, runId) {
      const off = { ...d, loadConfig: () => null };
      d.resultStoreFactory({ runId, scenarioId: 'login_smoke', projectRoot: d.projectRoot })
        .addStep({ step_id: 'launch', status: 'pass' });
      finalizeRun(off, { runId, scenarioId: 'login_smoke', metadata: {} });
      fs.mkdirSync(path.dirname(shot(d.projectRoot, runId)), { recursive: true });
      fs.writeFileSync(shot(d.projectRoot, runId), 'png');
    }

    const keepOne = () => ({ ...deps(), loadConfig: () => ({ retention: { runs_per_scenario: 1 } }) });

    test('re-finalizing an older run keeps the newer run and the older one', () => {
      const d = keepOne();
      finalizedRun(d, OLDER);
      finalizedRun(d, NEWER);

      // Re-open the older run (an agent deciding it) and finalize it again.
      d.resultStoreFactory({ runId: OLDER, scenarioId: 'login_smoke', projectRoot: d.projectRoot })
        .addStep({ step_id: 'decided', status: 'pass' });
      const { hints } = finalizeRun(d, { runId: OLDER, scenarioId: 'login_smoke', metadata: {} });

      expect(hints).toEqual([]);
      expect(fs.existsSync(resultOf(d.projectRoot, NEWER))).toBe(true);
      expect(fs.existsSync(shot(d.projectRoot, NEWER))).toBe(true);
      expect(fs.existsSync(resultOf(d.projectRoot, OLDER))).toBe(true);
      expect(fs.existsSync(shot(d.projectRoot, OLDER))).toBe(true);
    });

    test('finalizing the newest run removes the older ones beyond the kept count', () => {
      const d = keepOne();
      finalizedRun(d, OLDER);
      finalizedRun(d, NEWER);

      d.resultStoreFactory({ runId: NEWER, scenarioId: 'login_smoke', projectRoot: d.projectRoot })
        .addStep({ step_id: 'decided', status: 'pass' });
      finalizeRun(d, { runId: NEWER, scenarioId: 'login_smoke', metadata: {} });

      expect(fs.existsSync(resultOf(d.projectRoot, OLDER))).toBe(false);
      expect(fs.existsSync(shot(d.projectRoot, OLDER))).toBe(false);
      expect(fs.existsSync(resultOf(d.projectRoot, NEWER))).toBe(true);
      expect(fs.existsSync(shot(d.projectRoot, NEWER))).toBe(true);
    });
  });

  test('reads the config through the injected reader', () => {
    const loadConfig = jest.fn(() => null);
    finalizeRun({ ...deps(), loadConfig }, { runId: 'run_c', scenarioId: 's', metadata: {} });
    expect(loadConfig).toHaveBeenCalledTimes(1);
  });
});
