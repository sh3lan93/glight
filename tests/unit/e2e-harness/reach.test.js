'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const {
  AUTO_REACH_TAG, wantsAutoReach, suiteNeedsAutoReach, reachProblems, suiteReachProblems, withAutoReach,
} = require('../../../sample-app/scripts/lib/reach');
const { adjustmentCounts } = require('../../../src/result/adjustment-kinds');

const REPO = path.join(__dirname, '..', '..', '..');
const SET = ['config', 'set', 'run.auto_reach', 'true'];
const UNSET = ['config', 'unset', 'run.auto_reach'];

const reached = (swipes = 2) => ({
  step_id: 's2', assertion_id: null, kind: 'reached', message: 'scrolled', swipes, waited_ms: 0, by: 'glight',
});
const other = { step_id: 's1', assertion_id: null, kind: 'retried', message: 'passed on attempt 2', by: 'glight' };
// The run's `data` and result file for a list of adjustments.
const answer = (list) => ({ data: { adjustments: adjustmentCounts(list) }, result: { adjustments: list } });
const problems = (tags, { data, result }) => reachProblems({ scenarioId: 'sc', tags, data, result });

describe('the auto-reach tag', () => {
  test('is `auto-reach`', () => {
    expect(AUTO_REACH_TAG).toBe('auto-reach');
  });

  test('is a tag the scenario schema accepts', () => {
    const schema = require('../../../src/schemas/scenario_schema.json');
    const pattern = new RegExp(schema.properties.tags.items.pattern);
    expect(pattern.test(AUTO_REACH_TAG)).toBe(true);
  });

  test('a scenario wants the setting only when its tags include it', () => {
    expect(wantsAutoReach({ tags: ['smoke', 'auto-reach'] })).toBe(true);
    expect(wantsAutoReach({ tags: ['smoke'] })).toBe(false);
    expect(wantsAutoReach({})).toBe(false);
    expect(wantsAutoReach({ tags: 'auto-reach' })).toBe(false);
    expect(wantsAutoReach(undefined)).toBe(false);
  });

  test('the suite needs the setting when any scenario is tagged', () => {
    expect(suiteNeedsAutoReach([{ tags: [] }, { tags: ['auto-reach'] }])).toBe(true);
    expect(suiteNeedsAutoReach([{ tags: [] }, {}])).toBe(false);
    expect(suiteNeedsAutoReach([])).toBe(false);
  });
});

describe('reachProblems — a tagged scenario', () => {
  const tags = ['auto-reach'];

  test('one reached adjustment with a swipe is fine, whatever else was recorded', () => {
    expect(problems(tags, answer([reached(1), other]))).toEqual([]);
  });

  test('none is a problem', () => {
    expect(problems(tags, answer([other]))).not.toEqual([]);
  });

  test('missing adjustments read as none', () => {
    expect(problems(tags, { data: {}, result: {} })).not.toEqual([]);
  });

  test('the run data must count exactly 1', () => {
    const { result } = answer([reached()]);
    expect(problems(tags, { data: { adjustments: { reached: 2 } }, result })).toEqual([
      'sc: run data.adjustments.reached is 2, expected 1 (tagged auto-reach)',
    ]);
    expect(problems(tags, { data: {}, result })).toEqual([
      'sc: run data.adjustments.reached is 0, expected 1 (tagged auto-reach)',
    ]);
  });

  test('the result file must hold exactly one reached entry', () => {
    const { data } = answer([reached()]);
    expect(problems(tags, { data, result: { adjustments: [reached(), reached()] } })).toEqual([
      'sc: result file has 2 `reached` adjustment(s), expected 1 (tagged auto-reach)',
    ]);
  });

  test.each([0, undefined])('the entry needs at least one swipe (swipes %s)', (swipes) => {
    const { data } = answer([reached()]);
    const entry = { ...reached(), swipes };
    expect(problems(tags, { data, result: { adjustments: [entry] } })).toEqual([
      `sc: the \`reached\` adjustment has swipes ${swipes}, expected at least 1`,
    ]);
  });
});

describe('reachProblems — an untagged scenario', () => {
  test('no reached entry is fine, other kinds included', () => {
    expect(problems([], answer([other]))).toEqual([]);
    expect(problems(undefined, { data: {}, result: {} })).toEqual([]);
  });

  test('a reached count in the run data is a problem', () => {
    expect(problems([], { data: { adjustments: { reached: 1 } }, result: {} })).toEqual([
      'sc: run data.adjustments.reached is 1, expected 0 (not tagged auto-reach)',
    ]);
  });

  test('a reached entry in the result file is a problem', () => {
    expect(problems([], { data: {}, result: { adjustments: [reached()] } })).toEqual([
      'sc: result file has 1 `reached` adjustment(s), expected 0 (not tagged auto-reach)',
    ]);
  });
});

describe('suiteReachProblems', () => {
  // A suite entry carries only the adjustments total (src/run/suite/summary.js),
  // so the kinds are read from the result file it names.
  const entry = (id) => ({ scenario_id: id, result_path: `.glight/results/${id}.json` });
  const check = (entries, results, requested = entries.map((e) => e.scenario_id)) => suiteReachProblems({
    data: { scenarios: entries },
    requested,
    tagged: new Set(['far']),
    readResult: (file) => results[path.basename(file, '.json')] || null,
  });

  test('one reached on the tagged scenario and none elsewhere is fine', () => {
    const results = { far: { adjustments: [reached()] }, near: { adjustments: [other] } };
    expect(check([entry('far'), entry('near')], results)).toEqual([]);
  });

  test.each([[[]], [[reached(), reached()]]])('a tagged scenario must count exactly 1', (list) => {
    expect(check([entry('far')], { far: { adjustments: list } })).toEqual([
      `far: suite result has ${list.length} \`reached\` adjustment(s), expected 1 (tagged auto-reach)`,
    ]);
  });

  test('an untagged scenario must count 0', () => {
    expect(check([entry('near')], { near: { adjustments: [reached()] } })).toEqual([
      'near: suite result has 1 `reached` adjustment(s), expected 0 (not tagged auto-reach)',
    ]);
  });

  test('a scenario whose result file cannot be read is a problem', () => {
    expect(check([entry('near')], {})).toEqual([
      'near: suite result file ".glight/results/near.json" is missing',
    ]);
  });

  test('a tagged scenario the suite did not run counts none', () => {
    const notRun = { scenario_id: 'far', result_path: null };
    expect(check([notRun], {})).toEqual([
      'far: suite result has 0 `reached` adjustment(s), expected 1 (tagged auto-reach)',
    ]);
    expect(check([{ scenario_id: 'near', result_path: null }], {})).toEqual([]);
    expect(check([], {}, ['far'])).toEqual([
      'far: suite result has 0 `reached` adjustment(s), expected 1 (tagged auto-reach)',
    ]);
  });

  test('no suite data is suiteProblems\' to report', () => {
    expect(suiteReachProblems({ data: null, requested: ['far'], tagged: new Set(['far']), readResult: () => null }))
      .toEqual([]);
  });
});

describe('withAutoReach', () => {
  const recorder = () => {
    const calls = [];
    return { calls, run: async (args) => { calls.push(args); } };
  };

  test('off: runs the work and touches no config', async () => {
    const { calls, run } = recorder();
    await expect(withAutoReach(run, false, async () => 'done')).resolves.toBe('done');
    expect(calls).toEqual([]);
  });

  test('on: sets before the work and unsets after it', async () => {
    const { calls, run } = recorder();
    await expect(withAutoReach(run, true, async () => { calls.push('work'); return 'done'; })).resolves.toBe('done');
    expect(calls).toEqual([SET, 'work', UNSET]);
  });

  test('on: unsets when the work throws', async () => {
    const { calls, run } = recorder();
    await expect(withAutoReach(run, true, async () => { throw new Error('boom'); })).rejects.toThrow('boom');
    expect(calls).toEqual([SET, UNSET]);
  });
});

// The wiring in run-e2e.mjs, driven end to end against a stub `glight` that
// records its calls: a copy of the harness over two scenarios, one tagged.
describe('run-e2e.mjs with a tagged scenario', () => {
  const STUB = `#!/usr/bin/env node
'use strict';
const fs = require('fs');
const path = require('path');
const { suiteData } = require(${JSON.stringify(path.join(REPO, 'src/run/suite/summary'))});
const { adjustmentCounts } = require(${JSON.stringify(path.join(REPO, 'src/result/adjustment-kinds'))});
const { toJUnit } = require(${JSON.stringify(path.join(REPO, 'src/result/junit'))});
const { toHtml } = require(${JSON.stringify(path.join(REPO, 'src/result/html'))});

const args = process.argv.slice(2);
fs.appendFileSync(process.env.STUB_LOG, JSON.stringify(args.slice(0, args[0] === 'config' ? 4 : 2)) + '\\n');
const flag = (name) => args[args.indexOf(name) + 1];
const reply = (data) => console.log(JSON.stringify({ ok: true, data, error: null, hint: null, schema_version: '1' }));
const onFile = path.join('.glight', 'auto-reach');

// A reached entry whenever the setting is on and the scenario is tagged, as
// the runner would; STUB_REACH overrides that per phase.
function replayOne(file, runId, phase) {
  const sc = JSON.parse(fs.readFileSync(file, 'utf8'));
  let reach = fs.existsSync(onFile) && sc.tags.includes('auto-reach');
  if (process.env.STUB_REACH === phase + ':never') reach = false;
  if (process.env.STUB_REACH === phase + ':always') reach = true;
  const adjustments = reach
    ? [{ step_id: 's1', assertion_id: null, kind: 'reached', message: 'scrolled', swipes: 1, waited_ms: 0, by: 'glight' }]
    : [];
  const result = {
    run_id: runId, scenario_id: sc.scenario_id, status: 'passed', duration_seconds: 1,
    steps_executed: [], assertion_results: [], adjustments,
  };
  const resultPath = path.join('.glight', 'results', runId + '.json');
  fs.mkdirSync(path.dirname(resultPath), { recursive: true });
  fs.writeFileSync(resultPath, JSON.stringify(result));
  return { sc, result, resultPath };
}

if (args[0] === 'setup') {
  fs.mkdirSync(path.join('.glight', 'scenarios'), { recursive: true });
  reply({});
} else if (args[0] === 'config' && args[2] === 'run.auto_reach') {
  if (args[1] === 'set') fs.writeFileSync(onFile, args[3]);
  else fs.rmSync(onFile);
  reply({});
} else if (args[0] === 'session' && args[1] === 'status') {
  reply({ resolved_engine: 'mobilecli', resolved_engine_source: 'config', running: false });
} else if (args[0] === 'run') {
  const { result, resultPath } = replayOne(args[1], flag('--run-id'), 'run');
  fs.writeFileSync(flag('--junit'), toJUnit([result]).xml);
  reply({
    status: 'passed', failed_step: null, failures: [], pending: [], executor: { platform: 'android' },
    result_path: resultPath, junit_path: flag('--junit'), adjustments: adjustmentCounts(result.adjustments),
  });
} else if (args[0] === 'suite') {
  const files = args.slice(1, args.indexOf('--junit'));
  const runs = files.map((file, i) => replayOne(file, 'suite_' + i, 'suite'));
  fs.writeFileSync(flag('--junit'), toJUnit(runs.map((r) => r.result)).xml);
  fs.writeFileSync(flag('--html'), toHtml(runs.map((r) => r.result), { images: new Map() }).html);
  reply(suiteData(runs.map(({ sc, result, resultPath }) => ({
    scenario_id: sc.scenario_id, file: sc.scenario_id, run_id: result.run_id, status: 'passed',
    result_path: resultPath, error_kind: null, adjustments: result.adjustments.length,
  })), { durationSeconds: 1, junitPath: flag('--junit'), htmlPath: flag('--html') }));
} else {
  reply({});
}
`;

  let root;
  beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-e2e-reach-'));
    const pkg = path.join(root, 'pkg');
    fs.mkdirSync(path.join(pkg, 'bin'), { recursive: true });
    fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ name: 'glight-cli' }));
    fs.symlinkSync(path.join(REPO, 'src'), path.join(pkg, 'src'));
    fs.writeFileSync(path.join(pkg, 'bin', 'glight.js'), STUB, { mode: 0o755 });
    fs.cpSync(path.join(REPO, 'sample-app', 'scripts'), path.join(root, 'sample-app', 'scripts'), { recursive: true });
    const scenarios = path.join(root, 'sample-app', 'scenarios');
    fs.mkdirSync(path.join(scenarios, 'subscenarios'), { recursive: true });
    for (const [id, tags] of [['near', []], ['far', ['auto-reach']]]) {
      fs.writeFileSync(path.join(scenarios, `${id}.json`), JSON.stringify({ scenario_id: id, tags }));
    }
  });
  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

  let n = 0;
  function harness(env = {}) {
    n += 1;
    const dir = path.join(root, `out-${n}`);
    const log = path.join(root, `calls-${n}.log`);
    const clean = Object.fromEntries(
      Object.entries(process.env).filter(([k]) => !k.startsWith('E2E_') && k !== 'GITHUB_ACTIONS')
    );
    const child = spawnSync(process.execPath, [path.join(root, 'sample-app', 'scripts', 'run-e2e.mjs')], {
      env: {
        ...clean,
        GLIGHT_BIN: path.join(root, 'pkg', 'bin', 'glight.js'),
        E2E_ARTIFACTS_DIR: dir,
        E2E_SCENARIOS: 'near,far',
        STUB_LOG: log,
        ...env,
      },
      encoding: 'utf8',
    });
    const calls = fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    const summary = JSON.parse(fs.readFileSync(path.join(dir, 'summary.json'), 'utf8'));
    return { code: child.status, out: child.stdout + child.stderr, calls, summary };
  }

  // The run, suite and auto-reach calls, in order.
  const shape = (calls) => calls
    .filter((c) => c[0] === 'run' || c[0] === 'suite' || c[2] === 'run.auto_reach')
    .map((c) => (c[0] === 'config' ? c.join(' ') : `${c[0]} ${path.basename(c[1], '.json')}`));

  test('the setting is on for the tagged run and for the suite only, and the job passes', () => {
    const { code, out, calls, summary } = harness();
    expect(out).not.toContain('job FAILED');
    expect(code).toBe(0);
    expect(shape(calls)).toEqual([
      'run near',
      SET.join(' '), 'run far', UNSET.join(' '),
      SET.join(' '), 'suite near', UNSET.join(' '),
    ]);
    expect(summary.scenarios.map((s) => s.reach)).toEqual([[], []]);
    expect(summary.suite.problems).toEqual([]);
  });

  test('untagged scenarios only: no config call for the setting', () => {
    const { code, calls } = harness({ E2E_SCENARIOS: 'near' });
    expect(code).toBe(0);
    expect(shape(calls)).toEqual(['run near', 'suite near']);
  });

  test.each([
    ['run:never', 'far', 'expected 1 (tagged auto-reach)'],
    ['run:always', 'near', 'expected 0 (not tagged auto-reach)'],
  ])('a reach problem in a standalone run fails the job (%s)', (STUB_REACH, id, words) => {
    const { code, out, summary } = harness({ STUB_REACH });
    expect(code).toBe(1);
    expect(out).toContain(`job FAILED: ${id}\n`);
    expect(out).toContain(words);
    expect(summary.scenarios.find((s) => s.id === id).reach.join()).toContain(words);
  });

  test.each([
    ['suite:never', 'far: suite result has 0 `reached`'],
    ['suite:always', 'near: suite result has 1 `reached`'],
  ])('a reach problem in the suite fails the job (%s)', (STUB_REACH, words) => {
    const { code, out, summary } = harness({ STUB_REACH });
    expect(code).toBe(1);
    expect(out).toContain('job FAILED: glight suite\n');
    expect(summary.suite.problems.join()).toContain(words);
  });
});
