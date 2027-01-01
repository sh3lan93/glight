'use strict';

// #335: `result finalize --scenario` must not pass a run that never recorded
// part of the scenario. The repro: `glight run` stopped at a needs_agent step,
// the agent resolved that step and finalized without doing the rest.

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { handleResultAddAssertion, handleResultAddStep, handleResultFinalize, toEnvelope } = require('../../../src/cli');
const { ResultStore } = require('../../../src/result/store');
const { createValidators } = require('../../../src/scenario/validator');
const { exitCodeFor } = require('../../../src/output/envelope');

const SCENARIO = {
  $schema_version: '2.1',
  scenario_id: 'checkout',
  name: 'Checkout',
  description: 'Launch, then tap through.',
  platform: 'cross-platform',
  app_package: 'com.example.app',
  metadata: { app_version: 'test', environment: 'test' },
  steps: [
    { id: 'launch', action: 'launch_app', description: 'Launch the app' },
    { id: 'tap', action: 'tap', description: 'Tap buy', target: 'Buy' },
  ],
  assertions: [{ id: 'bought', after_step: 'tap', type: 'element_exists', description: 'Thanks shown', element_description: 'Thanks' }],
};

function invoke(fn) {
  try {
    return fn();
  } catch (err) {
    return toEnvelope(err);
  }
}

let n = 0;
// What `glight run` leaves when it stops at a needs_agent `launch`: the step
// recorded pending, the run finalized incomplete with the scenario's hash.
function pendingRun() {
  n += 1;
  const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-complete-'));
  const scenarioPath = path.join(projectRoot, 'checkout.json');
  fs.writeFileSync(scenarioPath, JSON.stringify(SCENARIO, null, 2));
  const sha = crypto.createHash('sha256').update(fs.readFileSync(scenarioPath)).digest('hex');
  const runId = `run_20261118_1300${String(n).padStart(2, '0')}`;
  const store = new ResultStore({ runId, scenarioId: 'checkout', projectRoot });
  store.addStep({ step_id: 'launch', status: 'skipped', needs_agent: true, error_message: 'launch it by hand' });
  const runner = {
    kind: 'runner', mauto_version: '0.0.1', engine: 'mobilecli', platform: 'android', device_id: 'emu',
    scenario_path: 'checkout.json', scenario_sha256: sha, mode: 'platform-agnostic',
  };
  expect(store.finalize({ executor: runner }).status).toBe('incomplete');
  const deps = { resultStoreFactory: (o) => new ResultStore(o), projectRoot, validators: createValidators() };
  const file = path.join(projectRoot, '.glight', 'results', `${runId}.json`);
  return { deps, runId, scenarioPath, file };
}

describe('result finalize --scenario reads unrecorded entries as incomplete (#335)', () => {
  test('the repro: the resolved step alone finalizes incomplete, exit 7, naming what is missing', () => {
    const { deps, runId, scenarioPath, file } = pendingRun();
    handleResultAddStep(deps, { runId, stepId: 'launch', status: 'pass' });

    const f = invoke(() => handleResultFinalize(deps, { runId, scenario: scenarioPath }));
    expect(f.exitKind).toBe('incomplete');
    expect(exitCodeFor(f.exitKind)).toBe(7);
    expect(f.envelope.ok).toBe(false);
    expect(f.envelope.error.kind).toBe('incomplete');
    expect(f.envelope.error.message).toBe(`run ${runId} incomplete: 1 declared step(s) and 1 assertion(s) never recorded`);
    expect(f.envelope.data).toMatchObject({ status: 'incomplete', unrecorded: { steps: ['tap'], assertions: [{ assertion_id: 'bought', step_id: 'tap', type: 'element_exists' }] } });
    expect(f.envelope.hint).toContain('Never recorded: steps tap; assertions bought.');
    expect(f.envelope.hint).toContain(`--step-id tap --status <pass|fail|skipped>`);
    // Filled from the scenario: the step it follows and its type.
    expect(f.envelope.hint).toContain(
      `glight result add-assertion --run-id ${runId} --step-id tap --assertion-id bought --type element_exists --pass <true|false> --message "<why>"`
    );
    // The file is written incomplete, and carries no `unrecorded` field: the
    // result schema is unchanged.
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(saved.status).toBe('incomplete');
    expect(saved).not.toHaveProperty('unrecorded');
  });

  test('recording the rest then passes, exit 0', () => {
    const { deps, runId, scenarioPath } = pendingRun();
    handleResultAddStep(deps, { runId, stepId: 'launch', status: 'pass' });
    expect(invoke(() => handleResultFinalize(deps, { runId, scenario: scenarioPath })).exitKind).toBe('incomplete');

    handleResultAddStep(deps, { runId, stepId: 'tap', status: 'pass' });
    handleResultAddAssertion(deps, { runId, stepId: 'tap', assertionId: 'bought', type: 'element_exists', pass: 'true' });
    const f = invoke(() => handleResultFinalize(deps, { runId, scenario: scenarioPath }));
    expect(f.exitKind).toBe('ok');
    expect(exitCodeFor(f.exitKind)).toBe(0);
    expect(f.envelope.data.status).toBe('passed');
    expect(f.envelope.data).not.toHaveProperty('unrecorded');
  });

  test('a step recorded skipped is recorded: its assertion still has to be', () => {
    const { deps, runId, scenarioPath } = pendingRun();
    handleResultAddStep(deps, { runId, stepId: 'launch', status: 'pass' });
    handleResultAddStep(deps, { runId, stepId: 'tap', status: 'skipped' });
    const f = invoke(() => handleResultFinalize(deps, { runId, scenario: scenarioPath }));
    expect(f.envelope.data.unrecorded).toEqual({ steps: [], assertions: [{ assertion_id: 'bought', step_id: 'tap', type: 'element_exists' }] });
  });

  test('explicit --status passed over gaps -> invalid_input, nothing written', () => {
    const { deps, runId, scenarioPath, file } = pendingRun();
    handleResultAddStep(deps, { runId, stepId: 'launch', status: 'pass' });
    const before = fs.readFileSync(file, 'utf8');
    const f = invoke(() => handleResultFinalize(deps, { runId, scenario: scenarioPath, status: 'passed' }));
    expect(f.exitKind).toBe('invalid_input');
    expect(f.envelope.error.message).toMatch(/never recorded/);
    expect(f.envelope.error.message).toContain('tap');
    expect(fs.readFileSync(file, 'utf8')).toBe(before);
  });

  test('explicit --status incomplete over gaps is allowed', () => {
    const { deps, runId, scenarioPath } = pendingRun();
    handleResultAddStep(deps, { runId, stepId: 'launch', status: 'pass' });
    const f = invoke(() => handleResultFinalize(deps, { runId, scenario: scenarioPath, status: 'incomplete' }));
    expect(f.exitKind).toBe('incomplete');
    expect(f.envelope.data.unrecorded).toEqual({ steps: ['tap'], assertions: [{ assertion_id: 'bought', step_id: 'tap', type: 'element_exists' }] });
  });

  test('a failed run stays failed: later steps legitimately never ran, no gaps reported', () => {
    const { deps, runId, scenarioPath } = pendingRun();
    handleResultAddStep(deps, { runId, stepId: 'launch', status: 'fail', errorMessage: 'crashed' });
    const f = invoke(() => handleResultFinalize(deps, { runId, scenario: scenarioPath }));
    expect(f.exitKind).toBe('test_failed');
    expect(f.envelope.data.status).toBe('failed');
    expect(f.envelope.data).not.toHaveProperty('unrecorded');
  });

  test('a run still pending also lists the gaps', () => {
    const { deps, runId, scenarioPath } = pendingRun();
    const f = invoke(() => handleResultFinalize(deps, { runId, scenario: scenarioPath }));
    expect(f.exitKind).toBe('incomplete');
    expect(f.envelope.data.unrecorded).toEqual({ steps: ['tap'], assertions: [{ assertion_id: 'bought', step_id: 'tap', type: 'element_exists' }] });
    expect(f.envelope.hint.split('\n')[0]).toBe('Pending step launch: launch it by hand');
    expect(f.envelope.hint).toContain('Never recorded: steps tap; assertions bought.');
  });
});

// #335 review B2: the status is decided under the store lock, from what the
// file holds then, not from a snapshot taken before it. A failed step landing
// between the snapshot and the lock must finalize the run failed (exit 6),
// not incomplete (exit 7) from the stale snapshot.
describe('finalize --scenario decides the status under the lock (#335)', () => {
  test('a failed step recorded after the snapshot finalizes failed, exit 6, no gaps', () => {
    const { deps, runId, scenarioPath, file } = pendingRun();
    handleResultAddStep(deps, { runId, stepId: 'launch', status: 'pass' });

    // finalizeRun constructs the store that finalizes last; count the
    // constructions in a dry run, then race the add-step in before that one.
    let total = 0;
    const counting = { ...deps, resultStoreFactory: (o) => { total += 1; return new ResultStore(o); } };
    const dry = pendingRun();
    handleResultAddStep(dry.deps, { runId: dry.runId, stepId: 'launch', status: 'pass' });
    invoke(() => handleResultFinalize({ ...counting, projectRoot: dry.deps.projectRoot }, { runId: dry.runId, scenario: dry.scenarioPath }));
    expect(total).toBeGreaterThan(1);

    let calls = 0;
    const racing = {
      ...deps,
      resultStoreFactory: (o) => {
        calls += 1;
        const store = new ResultStore(o);
        if (calls === total) {
          new ResultStore(o).addStep({ step_id: 'tap', status: 'fail', error_message: 'Buy missing' });
        }
        return store;
      },
    };
    const f = invoke(() => handleResultFinalize(racing, { runId, scenario: scenarioPath }));
    expect(f.envelope.data.status).toBe('failed');
    expect(f.exitKind).toBe('test_failed');
    expect(f.envelope.data).not.toHaveProperty('unrecorded');
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).status).toBe('failed');
  });
});

// #617 S30: the handover keeps what `glight run` recorded and adds what the
// agent's steps needed, each once, read back across separate verb calls.
describe('the handover keeps the run\'s adjustments and adds the agent\'s (#617)', () => {
  const HANDOVER = {
    ...SCENARIO,
    scenario_id: 'handover',
    steps: [
      { id: 'open', action: 'tap', description: 'Open the list', target: 'List' },
      { id: 'pick', action: 'tap', description: 'Pick one', target: 'Item' },
      { id: 'buy', action: 'tap', description: 'Tap buy', target: 'Buy' },
    ],
    assertions: [],
  };

  test('first_of_many from the runner on step 1, retried from the agent on step 3: two entries, nothing twice', () => {
    const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-handover-'));
    const scenarioPath = path.join(projectRoot, 'handover.json');
    fs.writeFileSync(scenarioPath, JSON.stringify(HANDOVER, null, 2));
    const sha = crypto.createHash('sha256').update(fs.readFileSync(scenarioPath)).digest('hex');
    const runId = 'run_20270101_130000';

    // What `glight run` leaves: step 1 passed on the first of two matches,
    // step 2 passed, step 3 left to the agent; finalized incomplete.
    const runner = new ResultStore({ runId, scenarioId: 'handover', projectRoot });
    runner.addStep({ step_id: 'open', status: 'passed' });
    runner.addAdjustment({
      step_id: 'open', kind: 'first_of_many', message: 'target "List" matched 2 elements; used the first', by: 'glight',
    });
    runner.addStep({ step_id: 'pick', status: 'passed' });
    runner.addStep({ step_id: 'buy', status: 'skipped', needs_agent: true, error_message: 'tap it by hand' });
    expect(runner.finalize({
      executor: { kind: 'runner', mauto_version: '0.0.1', engine: 'mobilecli', platform: 'android', device_id: 'emu',
        scenario_path: 'handover.json', scenario_sha256: sha },
    }).status).toBe('incomplete');

    // The agent, in separate verb calls (each builds its own store).
    const deps = { resultStoreFactory: (o) => new ResultStore(o), projectRoot, validators: createValidators() };
    const step = invoke(() => handleResultAddStep(deps, { runId, stepId: 'buy', status: 'pass', attempts: '2' }));
    expect(step.envelope.data.adjustments.map((e) => e.kind)).toEqual(['retried']);
    const f = invoke(() => handleResultFinalize(deps, { runId, scenario: scenarioPath }));
    expect(f.exitKind).toBe('ok');
    expect(f.envelope.data.status).toBe('passed');

    const saved = JSON.parse(fs.readFileSync(path.join(projectRoot, '.glight', 'results', `${runId}.json`), 'utf8'));
    expect(saved.adjustments).toEqual([
      { step_id: 'open', assertion_id: null, kind: 'first_of_many', message: 'target "List" matched 2 elements; used the first', by: 'glight' },
      { step_id: 'buy', assertion_id: null, kind: 'retried', message: 'passed on attempt 2', by: 'glight', attempts: 2 },
    ]);
    expect(f.envelope.hint).toContain('2 adjustments were recorded (1 retried, 1 first_of_many)');
  });
});

// #621: a failed or errored finalize names the repair guide, with or without
// hints of its own.
describe('the repair hint on a failed finalize (#621)', () => {
  const { finalizeAgainstScenario } = require('../../../src/result/finalize-against-scenario');
  const { REPAIR_HINT } = require('../../../src/result/repair-hint');
  const root = path.join(os.tmpdir(), 'glight-repair-hint');

  const finalize = (status, hints) => finalizeAgainstScenario(
    {
      projectRoot: root,
      finalizeRun: () => ({ result: { status, adjustments: [] }, store: { file: path.join(root, 'r.json') }, hints }),
    },
    { runId: 'run_1' },
  );

  test.each(['failed', 'error'])('%s, no other hint: before the sentence saying where to look', (status) => {
    expect(REPAIR_HINT).toBe('To find why it failed, and repair the scenario if it is out of date, follow `glight guide repair`.');
    expect(finalize(status, []).envelope.hint).toBe(
      `${REPAIR_HINT} See data.steps_executed and data.assertion_results for what failed; the result is saved to r.json.`,
    );
  });

  test.each(['failed', 'error'])('%s, with hints: after them', (status) => {
    expect(finalize(status, ['memory not updated: disk full']).envelope.hint).toBe(`memory not updated: disk full ${REPAIR_HINT}`);
  });

  test.each(['passed', 'incomplete'])('%s: absent', (status) => {
    expect(finalize(status, []).envelope.hint || '').not.toContain(REPAIR_HINT);
  });
});

