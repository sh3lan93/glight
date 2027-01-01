'use strict';

// `glight result prune` and the opt-in prune at finalize (#537).

const fs = require('fs');
const path = require('path');

const { handleResultPrune, handleResultFinalize, handleConfigSet, buildProgram, toEnvelope } = require('../../../src/cli');
const { ResultStore } = require('../../../src/result/store');
const { createValidators } = require('../../../src/scenario/validator');
const { exitCodeFor } = require('../../../src/output/envelope');
const { tmpDir, snapshot } = require('../../helpers/workspace-safety');

function project(config = {}) {
  const root = tmpDir('glight-result-prune-');
  fs.mkdirSync(path.join(root, '.glight', 'results'), { recursive: true });
  fs.writeFileSync(path.join(root, '.glight', 'config.json'), JSON.stringify(config));
  return root;
}

const resultPath = (root, runId) => path.join(root, '.glight', 'results', `${runId}.json`);

// A finalized run through the real store, its result file aged to `t`.
function finalized(root, runId, scenarioId, t) {
  const store = new ResultStore({ runId, scenarioId, projectRoot: root });
  store.addStep({ step_id: 'a', status: 'pass' });
  store.finalize({ status: 'passed', durationSeconds: 1 });
  const shots = path.join(root, '.glight', 'screenshots', scenarioId, runId);
  fs.mkdirSync(shots, { recursive: true });
  fs.writeFileSync(path.join(shots, 'step_a.png'), 'png');
  const when = new Date(1e12 + t * 1000);
  fs.utimesSync(resultPath(root, runId), when, when);
}

const prune = (root, opts = {}) => handleResultPrune({ projectRoot: root }, opts);

describe('handleResultPrune', () => {
  it('returns { dry_run, keep, removed, refused, kept } and removes the stale runs', () => {
    const root = project();
    finalized(root, 'r1', 'login', 1);
    finalized(root, 'r2', 'login', 2);
    finalized(root, 'r3', 'login', 3);

    const r = prune(root, { keep: '2' });

    expect(r.exitKind).toBe('ok');
    expect(r.envelope.ok).toBe(true);
    expect(r.envelope.data).toEqual({
      dry_run: false,
      keep: 2,
      removed: [{ run_id: 'r1', scenario_id: 'login', paths: ['.glight/screenshots/login/r1', '.glight/results/r1.json'] }],
      refused: [],
      kept: 2,
    });
    expect(fs.existsSync(resultPath(root, 'r1'))).toBe(false);
    expect(fs.existsSync(resultPath(root, 'r2'))).toBe(true);
  });

  it('--keep defaults to retention.runs_per_scenario', () => {
    const root = project({ retention: { runs_per_scenario: 1 } });
    finalized(root, 'r1', 'login', 1);
    finalized(root, 'r2', 'login', 2);
    const r = prune(root);
    expect(r.envelope.data.keep).toBe(1);
    expect(r.envelope.data.removed.map((x) => x.run_id)).toEqual(['r1']);
  });

  it('--keep wins over the config key', () => {
    const root = project({ retention: { runs_per_scenario: 1 } });
    finalized(root, 'r1', 'login', 1);
    finalized(root, 'r2', 'login', 2);
    const r = prune(root, { keep: '5' });
    expect(r.envelope.data.keep).toBe(5);
    expect(r.envelope.data.removed).toEqual([]);
  });

  it('with neither --keep nor the key fails invalid_input (exit 3) with a hint, deleting nothing', () => {
    const root = project();
    finalized(root, 'r1', 'login', 1);
    finalized(root, 'r2', 'login', 2);
    const before = snapshot(path.join(root, '.glight'));
    const r = prune(root);
    expect(r.exitKind).toBe('invalid_input');
    expect(exitCodeFor(r.exitKind)).toBe(3);
    expect(r.envelope.error.kind).toBe('invalid_input');
    expect(r.envelope.hint).toMatch(/--keep <n>.*retention\.runs_per_scenario/);
    expect(snapshot(path.join(root, '.glight'))).toEqual(before);
  });

  it.each(['0', '-1', '1.5', 'abc', ''])('--keep %j fails invalid_input', (keep) => {
    const root = project();
    const r = prune(root, { keep });
    expect(r.exitKind).toBe('invalid_input');
    expect(r.envelope.error.message).toMatch(/--keep/);
  });

  it('--scenario-id prunes one scenario only', () => {
    const root = project();
    finalized(root, 'l1', 'login', 1);
    finalized(root, 'l2', 'login', 2);
    finalized(root, 'c1', 'cart', 1);
    finalized(root, 'c2', 'cart', 2);
    const r = prune(root, { keep: '1', scenarioId: 'cart' });
    expect(r.envelope.data.removed.map((x) => x.run_id)).toEqual(['c1']);
    expect(fs.existsSync(resultPath(root, 'l1'))).toBe(true);
  });

  it('--dry-run lists what would go and deletes nothing', () => {
    const root = project();
    finalized(root, 'r1', 'login', 1);
    finalized(root, 'r2', 'login', 2);
    const before = snapshot(path.join(root, '.glight'));
    const r = prune(root, { keep: '1', dryRun: true });
    expect(r.envelope.data.dry_run).toBe(true);
    expect(r.envelope.data.removed.map((x) => x.run_id)).toEqual(['r1']);
    expect(snapshot(path.join(root, '.glight'))).toEqual(before);
  });

  it('a refused run is reported in data.refused and the hint, never claimed removed', () => {
    const root = project();
    const outside = tmpDir('glight-result-prune-outside-');
    finalized(root, 'r1', 'login', 1);
    finalized(root, 'r2', 'login', 2);
    fs.symlinkSync(outside, path.join(root, '.glight', 'results', 'r1'));
    const r = prune(root, { keep: '1' });
    expect(r.envelope.data.removed).toEqual([]);
    expect(r.envelope.data.refused).toEqual([expect.objectContaining({ run_id: 'r1', scenario_id: 'login' })]);
    expect(r.envelope.hint).toMatch(/1 run was refused/);
    expect(fs.existsSync(resultPath(root, 'r1'))).toBe(true);
  });

  it('a symlinked results/ fails environment', () => {
    const base = tmpDir('glight-result-prune-link-');
    const root = path.join(base, 'p');
    fs.mkdirSync(path.join(root, '.glight'), { recursive: true });
    fs.mkdirSync(path.join(base, 'outside'));
    fs.symlinkSync(path.join(base, 'outside'), path.join(root, '.glight', 'results'));
    let env;
    try {
      env = prune(root, { keep: '1' });
    } catch (err) {
      env = toEnvelope(err);
    }
    expect(env.exitKind).toBe('environment');
  });
});

describe('`result prune` registration', () => {
  it('is wired with --keep, --scenario-id and --dry-run, and needs a workspace', async () => {
    const cmd = buildProgram().commands.find((c) => c.name() === 'result').commands.find((c) => c.name() === 'prune');
    expect(cmd.options.map((o) => o.long).sort()).toEqual(['--dry-run', '--keep', '--scenario-id']);

    const cwd = tmpDir('glight-result-prune-none-');
    const calls = [];
    const emitters = {
      emit: (r) => calls.push(r), emitRaw: () => {}, finish: () => {}, setVerb: () => {}, setRunId: () => {},
      setSessionId: () => {}, setUsedDevice: () => {}, getRunId: () => null, getVerb: () => null,
    };
    await buildProgram({ workspace: { kind: 'none', searched: [cwd] }, cwd, emitters })
      .parseAsync(['node', 'glight', 'result', 'prune', '--keep', '1']);
    expect(calls).toHaveLength(1);
    expect(calls[0].exitKind).toBe('environment');
  });
});

describe('config set retention.runs_per_scenario', () => {
  it('stores an integer and refuses 0', () => {
    const root = project();
    expect(handleConfigSet({ projectRoot: root }, 'retention.runs_per_scenario', '3').exitKind).toBe('ok');
    expect(JSON.parse(fs.readFileSync(path.join(root, '.glight', 'config.json'), 'utf8')).retention).toEqual({ runs_per_scenario: 3 });
    expect(handleConfigSet({ projectRoot: root }, 'retention.runs_per_scenario', '0').exitKind).toBe('invalid_input');
  });
});

describe('finalize prunes only when retention.runs_per_scenario is set', () => {
  const deps = (root) => ({ resultStoreFactory: (o) => new ResultStore(o), projectRoot: root, validators: createValidators(), cwd: root });

  function openRun(root, runId) {
    new ResultStore({ runId, scenarioId: 'login', projectRoot: root }).addStep({ step_id: 'a', status: 'pass' });
  }

  it('with the key absent, 30 earlier runs are all kept', () => {
    const root = project();
    for (let i = 1; i <= 30; i += 1) finalized(root, `r${i}`, 'login', i);
    openRun(root, 'current');
    const r = handleResultFinalize(deps(root), { runId: 'current', scenarioId: 'login' });
    expect(r.exitKind).toBe('ok');
    const results = fs.readdirSync(path.join(root, '.glight', 'results')).filter((n) => n.endsWith('.json'));
    expect(results).toHaveLength(31);
  });

  it('with the key set, older runs go and the finalized one stays', () => {
    const root = project({ retention: { runs_per_scenario: 2 } });
    for (let i = 1; i <= 5; i += 1) finalized(root, `r${i}`, 'login', i);
    openRun(root, 'current');
    const r = handleResultFinalize(deps(root), { runId: 'current', scenarioId: 'login' });
    expect(r.exitKind).toBe('ok');
    const results = fs.readdirSync(path.join(root, '.glight', 'results')).filter((n) => n.endsWith('.json')).sort();
    expect(results).toEqual(['current.json', 'r5.json']);
  });

  it('a prune that fails leaves finalize ok, with the problem as a hint', () => {
    const root = project({ retention: { runs_per_scenario: 1 } });
    const outside = tmpDir('glight-result-prune-fin-');
    finalized(root, 'r1', 'login', 1);
    fs.symlinkSync(outside, path.join(root, '.glight', 'results', 'r1'));
    openRun(root, 'current');
    const r = handleResultFinalize(deps(root), { runId: 'current', scenarioId: 'login' });
    expect(r.exitKind).toBe('ok');
    expect(r.envelope.ok).toBe(true);
    expect(r.envelope.hint).toMatch(/results retention skipped/);
    expect(fs.existsSync(resultPath(root, 'r1'))).toBe(true);
  });
});
