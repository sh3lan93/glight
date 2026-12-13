'use strict';

// Results retention (#537): keep the newest N finalized runs of each scenario
// and remove the rest with everything that run wrote. Reference baselines,
// `glight assert` captures, in-progress runs and the run being finalized are
// never touched; a link anywhere deletes nothing.

const fs = require('fs');
const path = require('path');

const { pruneResults, retentionKeep, autoPruneResults } = require('../../../src/result/retention');
const { tmpDir, snapshot } = require('../../helpers/workspace-safety');

function project() {
  const root = tmpDir('glight-retention-');
  fs.mkdirSync(path.join(root, '.glight', 'results'), { recursive: true });
  fs.mkdirSync(path.join(root, '.glight', 'screenshots'), { recursive: true });
  return root;
}

const ws = (root, ...p) => path.join(root, '.glight', ...p);

// One run's files, as the writers lay them out. `t` is the result file's mtime
// in seconds (bigger is newer).
function writeRun(root, runId, scenarioId, t, { inProgress = false, body } = {}) {
  const file = ws(root, 'results', `${runId}.json`);
  const doc = body || (inProgress
    ? { run_id: runId, scenario_id: scenarioId, _in_progress: true, steps: [] }
    : { run_id: runId, scenario_id: scenarioId, status: 'passed', steps: [] });
  fs.writeFileSync(file, typeof doc === 'string' ? doc : JSON.stringify(doc));
  fs.mkdirSync(ws(root, 'screenshots', String(scenarioId), runId), { recursive: true });
  fs.writeFileSync(ws(root, 'screenshots', String(scenarioId), runId, 'step_a.png'), 'png');
  fs.mkdirSync(ws(root, 'screenshots', runId), { recursive: true });
  fs.writeFileSync(ws(root, 'screenshots', runId, 'tap-2026.png'), 'fail');
  fs.mkdirSync(ws(root, 'results', runId, 'screenshots'), { recursive: true });
  fs.writeFileSync(ws(root, 'results', runId, 'screenshots', 'step_a.png'), 'agent');
  const when = new Date(1e12 + t * 1000);
  fs.utimesSync(file, when, when);
}

const exists = (root, ...p) => fs.existsSync(ws(root, ...p));

function runGone(root, runId, scenarioId) {
  return !exists(root, 'results', `${runId}.json`)
    && !exists(root, 'screenshots', scenarioId, runId)
    && !exists(root, 'screenshots', runId)
    && !exists(root, 'results', runId);
}

function runIntact(root, runId, scenarioId) {
  return exists(root, 'results', `${runId}.json`)
    && exists(root, 'screenshots', scenarioId, runId, 'step_a.png')
    && exists(root, 'screenshots', runId, 'tap-2026.png')
    && exists(root, 'results', runId, 'screenshots', 'step_a.png');
}

describe('pruneResults', () => {
  it('keeps the newest N runs per scenario and removes every artifact of the rest', () => {
    const root = project();
    for (let i = 1; i <= 4; i += 1) writeRun(root, `login_${i}`, 'login', i);
    writeRun(root, 'cart_1', 'cart', 0); // the oldest overall, but its scenario's only run

    const out = pruneResults(root, { keep: 2 });

    expect(out.removed.map((r) => r.run_id).sort()).toEqual(['login_1', 'login_2']);
    expect(out.kept).toBe(3);
    expect(out.refused).toEqual([]);
    expect(runGone(root, 'login_1', 'login')).toBe(true);
    expect(runGone(root, 'login_2', 'login')).toBe(true);
    expect(runIntact(root, 'login_3', 'login')).toBe(true);
    expect(runIntact(root, 'login_4', 'login')).toBe(true);
    expect(runIntact(root, 'cart_1', 'cart')).toBe(true);
  });

  it('reports each removed run with its project-relative paths', () => {
    const root = project();
    writeRun(root, 'old', 'login', 1);
    writeRun(root, 'new', 'login', 2);
    const { removed } = pruneResults(root, { keep: 1 });
    expect(removed).toEqual([{
      run_id: 'old',
      scenario_id: 'login',
      paths: [
        '.glight/screenshots/login/old',
        '.glight/screenshots/old',
        '.glight/results/old',
        '.glight/results/old.json',
      ],
    }]);
  });

  it('never touches screenshots/reference/ or screenshots/assert/ (byte-identical after)', () => {
    const root = project();
    fs.mkdirSync(ws(root, 'screenshots', 'reference', 'login'), { recursive: true });
    fs.writeFileSync(ws(root, 'screenshots', 'reference', 'login', 'home.png'), 'baseline');
    fs.mkdirSync(ws(root, 'screenshots', 'assert', 'assert_20261201_101010_ab'), { recursive: true });
    fs.writeFileSync(ws(root, 'screenshots', 'assert', 'assert_20261201_101010_ab', 'actual.png'), 'actual');
    for (let i = 1; i <= 3; i += 1) writeRun(root, `r${i}`, 'login', i);
    const ref = snapshot(ws(root, 'screenshots', 'reference'));
    const asserted = snapshot(ws(root, 'screenshots', 'assert'));

    pruneResults(root, { keep: 1 });

    expect(snapshot(ws(root, 'screenshots', 'reference'))).toEqual(ref);
    expect(snapshot(ws(root, 'screenshots', 'assert'))).toEqual(asserted);
  });

  it('refuses a run or scenario id of reference or assert, so their screenshot dirs can never be a target', () => {
    const root = project();
    writeRun(root, 'reference', 'login', 1);
    writeRun(root, 'assert', 'login', 2);
    writeRun(root, 'r_ref', 'reference', 3);
    writeRun(root, 'r_ass', 'assert', 4);
    writeRun(root, 'r_new1', 'reference', 5);
    writeRun(root, 'r_new2', 'assert', 6);
    writeRun(root, 'login_new', 'login', 7);

    const out = pruneResults(root, { keep: 1 });

    expect(out.removed).toEqual([]);
    expect(exists(root, 'results', 'reference.json')).toBe(true);
    expect(exists(root, 'screenshots', 'reference', 'r_ref', 'step_a.png')).toBe(true);
  });

  // The folder each non-run screenshot builder writes under screenshots/, read
  // back from the path it builds; retention must refuse every one, and the
  // export it reads must be exactly these (PR #543 review).
  describe('the reserved screenshot folders come from the path builders', () => {
    const screenshots = require('../../../src/run/screenshots');
    const firstUnderScreenshots = (root, file) =>
      path.relative(ws(root, 'screenshots'), file).split(path.sep)[0];
    const root0 = project();
    const built = [
      firstUnderScreenshots(root0, screenshots.referencePathFor(root0, 's', 'a')),
      firstUnderScreenshots(root0, screenshots.assertArtifacts({
        projectRoot: root0, input: { reference_screenshot: 'x.png' }, now: new Date(0),
      }).actual),
    ];

    it('exports exactly the folders the builders write', () => {
      expect([...screenshots.RESERVED_SCREENSHOT_DIRS].sort()).toEqual([...built].sort());
    });

    it.each(built)('a run whose run_id and scenario_id are %s is never a candidate', (name) => {
      const root = project();
      // scenario_id = name: two runs, so keep 1 would remove the older.
      writeRun(root, 'older', name, 2);
      writeRun(root, 'newest', name, 3);
      // run_id = name: the oldest login run, so keep 1 would remove it.
      writeRun(root, name, 'login', 0);
      writeRun(root, 'old_login', 'login', 1);
      writeRun(root, 'new_login', 'login', 5);

      const out = pruneResults(root, { keep: 1 });

      expect(out.removed.map((r) => r.run_id)).toEqual(['old_login']);
      expect(runIntact(root, name, 'login')).toBe(true);
      expect(runIntact(root, 'older', name)).toBe(true);
      expect(runIntact(root, 'newest', name)).toBe(true);
    });
  });

  it('never touches an in-progress run, however old', () => {
    const root = project();
    writeRun(root, 'running', 'login', 1, { inProgress: true });
    writeRun(root, 'done1', 'login', 2);
    writeRun(root, 'done2', 'login', 3);

    const out = pruneResults(root, { keep: 1 });

    expect(out.removed.map((r) => r.run_id)).toEqual(['done1']);
    expect(runIntact(root, 'running', 'login')).toBe(true);
  });

  it('never removes the run being finalized; ranked oldest, it stays beside the newest N', () => {
    const root = project();
    writeRun(root, 'current', 'login', 1); // older than the rest, on purpose
    writeRun(root, 'a', 'login', 2);
    writeRun(root, 'b', 'login', 3);
    writeRun(root, 'c', 'login', 4);
    writeRun(root, 'other', 'cart', 0);

    const out = pruneResults(root, { keep: 2, except: 'current' });

    expect(runIntact(root, 'current', 'login')).toBe(true);
    expect(out.removed.map((r) => r.run_id)).toEqual(['a']);
    expect(runIntact(root, 'b', 'login')).toBe(true);
    expect(runIntact(root, 'c', 'login')).toBe(true);
    expect(runIntact(root, 'other', 'cart')).toBe(true);
  });

  it('skips results it cannot vouch for: bad JSON, a run_id that is not the file name, no scenario, an unsafe id', () => {
    const root = project();
    writeRun(root, 'garbled', 'login', 1, { body: '{not json' });
    writeRun(root, 'renamed', 'login', 2, { body: { run_id: 'something_else', scenario_id: 'login' } });
    writeRun(root, 'noscenario', 'login', 3, { body: { run_id: 'noscenario', scenario_id: null } });
    writeRun(root, 'dotdot', 'login', 4, { body: { run_id: 'dotdot', scenario_id: '..' } });
    writeRun(root, 'sep', 'login', 5, { body: { run_id: 'sep', scenario_id: 'a/b' } });
    // A newer twin for each unsafe scenario id, so without the check the older
    // one would be stale in its own group.
    writeRun(root, 'noscenario2', 'login', 8, { body: { run_id: 'noscenario2', scenario_id: null } });
    writeRun(root, 'dotdot2', 'login', 8, { body: { run_id: 'dotdot2', scenario_id: '..' } });
    writeRun(root, 'sep2', 'login', 8, { body: { run_id: 'sep2', scenario_id: 'a/b' } });
    writeRun(root, 'n1', 'login', 6);
    writeRun(root, 'n2', 'login', 7);

    const out = pruneResults(root, { keep: 1 });

    expect(out.removed.map((r) => r.run_id)).toEqual(['n1']);
    for (const id of ['garbled', 'renamed', 'noscenario', 'dotdot', 'sep']) {
      expect(exists(root, 'results', `${id}.json`)).toBe(true);
    }
  });

  it('--scenario limits the prune to one scenario', () => {
    const root = project();
    writeRun(root, 'l1', 'login', 1);
    writeRun(root, 'l2', 'login', 2);
    writeRun(root, 'c1', 'cart', 1);
    writeRun(root, 'c2', 'cart', 2);

    const out = pruneResults(root, { keep: 1, scenarioId: 'cart' });

    expect(out.removed.map((r) => r.run_id)).toEqual(['c1']);
    expect(out.kept).toBe(1);
    expect(runIntact(root, 'l1', 'login')).toBe(true);
  });

  it('a dry run deletes nothing and lists the same set', () => {
    const root = project();
    for (let i = 1; i <= 3; i += 1) writeRun(root, `r${i}`, 'login', i);
    const before = snapshot(ws(root));

    const dry = pruneResults(root, { keep: 1, dryRun: true });
    expect(snapshot(ws(root))).toEqual(before);

    const real = pruneResults(root, { keep: 1 });
    expect(dry.removed).toEqual(real.removed);
    expect(dry.kept).toBe(real.kept);
  });

  it('a failure-capture dir that shares a scenario\'s name loses only its own captures', () => {
    const root = project();
    // run id `cart` == scenario id `cart`: screenshots/cart/ holds the cart
    // scenario's run dirs AND run `cart`'s failure captures.
    writeRun(root, 'cart', 'login', 1);
    writeRun(root, 'login_new', 'login', 2);
    writeRun(root, 'c_run', 'cart', 3);

    const { removed } = pruneResults(root, { keep: 1 });

    expect(exists(root, 'screenshots', 'cart', 'tap-2026.png')).toBe(false);
    expect(runIntact(root, 'c_run', 'cart')).toBe(true);
    // The directory it keeps is not reported removed: only its own files are.
    expect(removed).toEqual([{
      run_id: 'cart',
      scenario_id: 'login',
      paths: [
        '.glight/screenshots/login/cart',
        '.glight/screenshots/cart/tap-2026.png',
        '.glight/results/cart',
        '.glight/results/cart.json',
      ],
    }]);
  });

  it('a dry run of a run whose id is a scenario id lists only what the real prune removes', () => {
    const root = project();
    writeRun(root, 'cart', 'login', 1);
    writeRun(root, 'login_new', 'login', 2);
    writeRun(root, 'c_run', 'cart', 3);

    const dry = pruneResults(root, { keep: 1, dryRun: true });
    const real = pruneResults(root, { keep: 1 });
    expect(dry.removed).toEqual(real.removed);
  });

  it('a symlinked artifact dir refuses that run whole, deleting nothing inside or outside', () => {
    const root = project();
    const outside = tmpDir('glight-retention-outside-');
    fs.writeFileSync(path.join(outside, 'secret.png'), 'outside');
    writeRun(root, 'old', 'login', 1);
    writeRun(root, 'new', 'login', 2);
    fs.rmSync(ws(root, 'results', 'old'), { recursive: true });
    fs.symlinkSync(outside, ws(root, 'results', 'old'));
    const before = snapshot(outside);

    const out = pruneResults(root, { keep: 1 });

    expect(out.removed).toEqual([]);
    expect(out.refused).toEqual([expect.objectContaining({ run_id: 'old', scenario_id: 'login', message: expect.stringMatching(/symbolic link/) })]);
    expect(snapshot(outside)).toEqual(before);
    expect(exists(root, 'results', 'old.json')).toBe(true);
    expect(exists(root, 'screenshots', 'login', 'old', 'step_a.png')).toBe(true);
  });

  it('a symlinked results/ throws the refusal and deletes nothing outside', () => {
    const base = tmpDir('glight-retention-link-');
    const root = path.join(base, 'project');
    const outside = path.join(base, 'outside');
    fs.mkdirSync(path.join(root, '.glight'), { recursive: true });
    fs.mkdirSync(outside);
    for (let i = 1; i <= 3; i += 1) {
      fs.writeFileSync(path.join(outside, `r${i}.json`), JSON.stringify({ run_id: `r${i}`, scenario_id: 's' }));
    }
    fs.symlinkSync(outside, path.join(root, '.glight', 'results'));
    const before = snapshot(outside);

    expect(() => pruneResults(root, { keep: 1 })).toThrow(/symbolic link/);
    expect(snapshot(outside)).toEqual(before);
  });

  it('no results dir is nothing to prune', () => {
    const root = tmpDir('glight-retention-bare-');
    fs.mkdirSync(path.join(root, '.glight'));
    expect(pruneResults(root, { keep: 1 })).toEqual({ removed: [], refused: [], kept: 0 });
  });
});

// A finalized run can be re-opened and finalized again (an agent deciding its
// pending assertions), which rewrites its result file. Which run is newest is
// the start time its id names, never the file's mtime; mtime is the fallback
// for an id not in makeRunId's format only.
describe('pruneResults ordering', () => {
  const { ResultStore } = require('../../../src/result/store');
  const OLDER = 'run_20261201_100000';
  const NEWER = 'run_20261202_100000';

  // A run written through the real store, its screenshots beside it, its
  // result file's mtime set to `t` seconds.
  function storeRun(root, runId, t) {
    const store = new ResultStore({ runId, scenarioId: 'login', projectRoot: root });
    store.addStep({ step_id: 'a', status: 'pass' });
    store.finalize({ status: 'passed', durationSeconds: 1 });
    writeRun(root, runId, 'login', t, { body: fs.readFileSync(ws(root, 'results', `${runId}.json`), 'utf8') });
  }

  const mtime = (root, runId) => fs.statSync(ws(root, 'results', `${runId}.json`)).mtimeMs;

  it('a re-opened, re-finalized older run does not outrank the newer one', () => {
    const root = project();
    storeRun(root, OLDER, 1);
    storeRun(root, NEWER, 2);

    // Re-open the older run through the store and finalize it again.
    const reopened = new ResultStore({ runId: OLDER, scenarioId: 'login', projectRoot: root });
    reopened.addStep({ step_id: 'decided', status: 'pass' });
    reopened.finalize({ status: 'passed', durationSeconds: 1 });
    expect(mtime(root, OLDER)).toBeGreaterThan(mtime(root, NEWER));

    const out = pruneResults(root, { keep: 1 });

    expect(out.removed.map((r) => r.run_id)).toEqual([OLDER]);
    expect(runIntact(root, NEWER, 'login')).toBe(true);
    expect(runGone(root, OLDER, 'login')).toBe(true);
  });

  it('orders well-formed ids by the time they name, whatever the file mtimes say', () => {
    const root = project();
    writeRun(root, NEWER, 'login', 1);
    writeRun(root, OLDER, 'login', 2);
    const out = pruneResults(root, { keep: 1 });
    expect(out.removed.map((r) => r.run_id)).toEqual([OLDER]);
    expect(runIntact(root, NEWER, 'login')).toBe(true);
  });

  it('an id not in the format falls back to its result file mtime', () => {
    const root = project();
    writeRun(root, 'login_b', 'login', 1);
    writeRun(root, 'login_a', 'login', 2);
    const out = pruneResults(root, { keep: 1 });
    expect(out.removed.map((r) => r.run_id)).toEqual(['login_b']);
    expect(runIntact(root, 'login_a', 'login')).toBe(true);
  });

  it('compares a well-formed id\'s start time with another id\'s mtime on one clock', () => {
    const root = project();
    // run_20261202_100000 names 2026-12-02T10:00:00Z; the custom id's file is
    // a day later.
    writeRun(root, NEWER, 'login', 0);
    const custom = Date.UTC(2026, 11, 3, 10, 0, 0) / 1000 - 1e9;
    writeRun(root, 'custom', 'login', custom);
    expect(pruneResults(root, { keep: 1 }).removed.map((r) => r.run_id)).toEqual([NEWER]);
  });

  // Equal times: the greater run id counts as newer (as a later id names a
  // later start), whatever order results/ lists them in.
  it('breaks a tie on the run id, so the outcome never depends on listing order', () => {
    const root = project();
    writeRun(root, 'tie_a', 'login', 5);
    writeRun(root, 'tie_b', 'login', 5);
    expect(pruneResults(root, { keep: 1 }).removed.map((r) => r.run_id)).toEqual(['tie_a']);
  });
});

describe('retentionKeep', () => {
  it('is the configured integer >= 1, else null (off)', () => {
    expect(retentionKeep({ retention: { runs_per_scenario: 3 } })).toBe(3);
    expect(retentionKeep({})).toBeNull();
    expect(retentionKeep(null)).toBeNull();
    expect(retentionKeep({ retention: { runs_per_scenario: 0 } })).toBeNull();
    expect(retentionKeep({ retention: { runs_per_scenario: '3' } })).toBeNull();
  });
});

describe('autoPruneResults (finalize)', () => {
  it('with the key absent deletes nothing, however many runs there are', () => {
    const root = project();
    for (let i = 1; i <= 30; i += 1) writeRun(root, `r${i}`, 'login', i);
    const before = snapshot(ws(root));
    expect(autoPruneResults(root, { except: 'r30', config: {} })).toBeNull();
    expect(snapshot(ws(root))).toEqual(before);
  });

  it('with the key set prunes other runs and keeps the current one', () => {
    const root = project();
    for (let i = 1; i <= 5; i += 1) writeRun(root, `r${i}`, 'login', i);
    expect(autoPruneResults(root, { except: 'r1', config: { retention: { runs_per_scenario: 2 } } })).toBeNull();
    expect(runIntact(root, 'r1', 'login')).toBe(true);
    expect(runIntact(root, 'r5', 'login')).toBe(true);
    expect(runIntact(root, 'r4', 'login')).toBe(true);
    expect(runGone(root, 'r3', 'login')).toBe(true);
    expect(runGone(root, 'r2', 'login')).toBe(true);
  });

  it('never throws: a refusal comes back as a hint', () => {
    const base = tmpDir('glight-retention-auto-');
    const root = path.join(base, 'project');
    fs.mkdirSync(path.join(root, '.glight'), { recursive: true });
    fs.mkdirSync(path.join(base, 'outside'));
    fs.symlinkSync(path.join(base, 'outside'), path.join(root, '.glight', 'results'));
    const hint = autoPruneResults(root, { except: 'x', config: { retention: { runs_per_scenario: 1 } } });
    expect(hint).toMatch(/^results retention skipped: /);
  });
});
