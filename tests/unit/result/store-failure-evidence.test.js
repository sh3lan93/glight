'use strict';

// ResultStore's failure evidence and start crash list (#618): the root facts
// and per-failure entries a failed run records, and the crash list read at the
// start of `glight run`, which later records compare against (S1, S3, S16,
// S23, S28, S36, S41, S42).

const os = require('os');
const fs = require('fs');
const path = require('path');

const { ResultStore } = require('../../../src/result/store');
const { makeRedactor } = require('../../../src/run/secrets');
const { createCliAjv } = require('../../../src/schemas/cli-ajv');
const schema = require('../../../src/schemas/result_schema.json');

const RUN_ID = 'run_20270101_101500';
const tmpRoot = () => fs.mkdtempSync(path.join(os.tmpdir(), 'glight-store-evidence-'));
const readFile = (store) => JSON.parse(fs.readFileSync(store.file, 'utf8'));
const validate = createCliAjv().compile(schema);

const ROOT = {
  screen: { width: 1080, height: 2400 },
  app_in_front: 'com.example.app',
  app_expected: 'com.example.app',
  crash: 'none',
};

function entry(overrides = {}) {
  return {
    step_id: 'tap_checkout',
    assertion_id: null,
    by: 'glight',
    timed_out: false,
    target_state: 'not_listed',
    elements: [{ text: 'Cart', label: null, type: 'Button', bounds: [0, 0, 100, 50] }],
    elements_truncated: false,
    ...overrides,
  };
}

const BASELINE = [{ id: 'r1', process: 'com.example.app', timestamp: '2027-01-01T10:00:00Z' }];

function failedStore(projectRoot = tmpRoot(), opts = {}) {
  const store = new ResultStore({ runId: RUN_ID, scenarioId: 'checkout', projectRoot, ...opts });
  store.addStep({ step_id: 'tap_checkout', status: 'failed', error_message: 'no element matches "Checkout"' });
  return store;
}

describe('ResultStore failure evidence (#618)', () => {
  test('a failed finalize writes the evidence recorded, and the result validates (S1, S28)', () => {
    const store = failedStore();
    store.recordFailureEvidence({ root: ROOT, entry: entry() });
    const result = store.finalize({});
    expect(result.status).toBe('failed');
    expect(result.failure_evidence).toEqual({ ...ROOT, failures: [entry()] });
    expect(readFile(store).failure_evidence).toEqual({ ...ROOT, failures: [entry()] });
    expect(validate(result)).toBe(true);
  });

  test('an errored finalize writes it too', () => {
    const store = failedStore();
    store.recordFailureEvidence({ root: ROOT, entry: entry() });
    expect(store.finalize({ status: 'error' }).failure_evidence.failures).toHaveLength(1);
  });

  test('the evidence survives the one-shot reload and is readable through failureEvidence()', () => {
    const projectRoot = tmpRoot();
    failedStore(projectRoot).recordFailureEvidence({ root: ROOT, entry: entry({ by: 'agent' }) });
    const reopened = new ResultStore({ runId: RUN_ID, projectRoot });
    const read = reopened.failureEvidence();
    expect(read).toEqual({ ...ROOT, failures: [entry({ by: 'agent' })] });
    // A copy: writing through it changes nothing.
    read.failures.push(entry({ step_id: 'x' }));
    expect(reopened.failureEvidence().failures).toHaveLength(1);
    expect(reopened.finalize({}).failure_evidence.failures).toEqual([entry({ by: 'agent' })]);
  });

  test('an entry for the same step and assertion replaces the earlier one; others are added (S41)', () => {
    const store = failedStore();
    store.recordFailureEvidence({ root: ROOT, entry: entry({ target_state: 'off_screen' }) });
    store.recordFailureEvidence({ root: { ...ROOT, crash: 'unknown' }, entry: entry({ target_state: 'not_listed' }) });
    store.recordFailureEvidence({ root: ROOT, entry: entry({ assertion_id: 'welcome_shown', target_state: 'on_screen' }) });
    const evidence = store.failureEvidence();
    expect(evidence.crash).toBe('none');
    expect(evidence.failures.map((e) => [e.step_id, e.assertion_id, e.target_state])).toEqual([
      ['tap_checkout', null, 'not_listed'],
      ['tap_checkout', 'welcome_shown', 'on_screen'],
    ]);
  });

  test('an entry with no step or an unknown by is refused and nothing is written', () => {
    const store = failedStore();
    expect(() => store.recordFailureEvidence({ root: ROOT, entry: entry({ step_id: '' }) })).toThrow(/step_id/);
    expect(() => store.recordFailureEvidence({ root: ROOT, entry: entry({ by: 'someone' }) })).toThrow(/by/);
    expect(store.failureEvidence()).toBeNull();
    expect('failure_evidence' in readFile(store)).toBe(false);
  });

  test('nothing recorded: no key, in progress or finalized (S2)', () => {
    const store = failedStore();
    expect(store.failureEvidence()).toBeNull();
    expect('failure_evidence' in readFile(store)).toBe(false);
    const result = store.finalize({});
    expect('failure_evidence' in result).toBe(false);
    expect('_failure_evidence' in result).toBe(false);
  });

  test('a finalize that derives incomplete or passed writes no failure_evidence; the entries wait for a failed one (S42)', () => {
    const projectRoot = tmpRoot();
    const store = new ResultStore({ runId: RUN_ID, scenarioId: 'checkout', projectRoot });
    store.addStep({ step_id: 'open', status: 'passed' });
    store.addAssertion({ step_id: 'open', assertion_id: 'a_pending', type: 'visual', status: 'needs_agent' });
    store.recordFailureEvidence({ root: ROOT, entry: entry({ by: 'agent' }) });
    const incomplete = store.finalize({});
    expect(incomplete.status).toBe('incomplete');
    expect('failure_evidence' in incomplete).toBe(false);
    expect(validate(incomplete)).toBe(true);

    // The next one-shot verb re-opens the file and fails the run.
    const reopened = new ResultStore({ runId: RUN_ID, projectRoot });
    expect(reopened.failureEvidence().failures).toEqual([entry({ by: 'agent' })]);
    reopened.addAssertion({ step_id: 'open', assertion_id: 'a_pending', type: 'visual', status: 'failed' });
    const failed = reopened.finalize({});
    expect(failed.status).toBe('failed');
    expect(failed.failure_evidence.failures).toEqual([entry({ by: 'agent' })]);
    expect('_failure_evidence' in failed).toBe(false);
  });

  test('a passed finalize writes no failure_evidence key', () => {
    const store = new ResultStore({ runId: RUN_ID, scenarioId: 'checkout', projectRoot: tmpRoot() });
    store.addStep({ step_id: 'open', status: 'passed' });
    store.recordFailureEvidence({ root: ROOT, entry: entry() });
    const result = store.finalize({});
    expect(result.status).toBe('passed');
    expect('failure_evidence' in result).toBe(false);
  });

  test('a secret in an element is masked in the in-progress and the finalized file (S23)', () => {
    const secrets = new Set(['hunter2']);
    const { redactDeep } = makeRedactor(secrets);
    const store = failedStore(tmpRoot(), { redact: redactDeep });
    store.recordFailureEvidence({
      root: ROOT,
      entry: entry({ elements: [{ text: 'hunter2', label: 'pw hunter2', type: 'EditText', bounds: null }] }),
    });
    const inProgress = fs.readFileSync(store.file, 'utf8');
    expect(inProgress).not.toContain('hunter2');
    expect(inProgress).toContain('***');
    const result = store.finalize({});
    expect(fs.readFileSync(store.file, 'utf8')).not.toContain('hunter2');
    expect(result.failure_evidence.failures[0].elements[0].text).toBe('***');
  });
});

describe('ResultStore start crash list (#618)', () => {
  test('is normalized, kept in the in-progress file and reloaded (S3, S42)', () => {
    const projectRoot = tmpRoot();
    const store = new ResultStore({ runId: RUN_ID, scenarioId: 'checkout', projectRoot });
    expect(store.crashBaseline()).toBeNull();
    store.setCrashBaseline([{ id: 'r1', process: 'com.example.app', timestamp: '2027-01-01T10:00:00Z', extra: 'x' }, { id: 'r2' }]);
    const expected = [...BASELINE, { id: 'r2', process: null, timestamp: null }];
    expect(readFile(store)._crash_baseline).toEqual(expected);
    const reopened = new ResultStore({ runId: RUN_ID, projectRoot });
    const read = reopened.crashBaseline();
    expect(read).toEqual(expected);
    read.push({ id: 'r3' });
    expect(reopened.crashBaseline()).toHaveLength(2);
  });

  test('a list that is not an array is refused', () => {
    const store = new ResultStore({ runId: RUN_ID, projectRoot: tmpRoot() });
    expect(() => store.setCrashBaseline(null)).toThrow(/array/);
  });

  test('survives a finalize that derives incomplete, for the agent that continues the run (S42)', () => {
    const projectRoot = tmpRoot();
    const store = new ResultStore({ runId: RUN_ID, scenarioId: 'checkout', projectRoot });
    store.setCrashBaseline(BASELINE);
    store.addStep({ step_id: 'pick_color', status: 'skipped', needs_agent: true, error_message: 'needs an agent' });
    const incomplete = store.finalize({});
    expect(incomplete.status).toBe('incomplete');
    expect(validate(incomplete)).toBe(true);

    const reopened = new ResultStore({ runId: RUN_ID, projectRoot });
    expect(reopened.crashBaseline()).toEqual(BASELINE);
    reopened.addStep({ step_id: 'pick_color', status: 'failed', error_message: 'no swatch' });
    reopened.recordFailureEvidence({ root: { ...ROOT, crash: 'found' }, entry: entry({ step_id: 'pick_color', by: 'agent' }) });
    expect(readFile(reopened)._crash_baseline).toEqual(BASELINE);
    const failed = reopened.finalize({});
    expect(failed.status).toBe('failed');
    expect(failed.failure_evidence.crash).toBe('found');
  });

  test('never appears in a finalized result that failed, errored or passed', () => {
    for (const [status, stepStatus] of [['failed', 'failed'], ['error', 'failed'], ['passed', 'passed']]) {
      const store = new ResultStore({ runId: RUN_ID, scenarioId: 'checkout', projectRoot: tmpRoot() });
      store.setCrashBaseline(BASELINE);
      store.addStep({ step_id: 's', status: stepStatus });
      store.recordFailureEvidence({ root: ROOT, entry: entry({ step_id: 's' }) });
      const result = store.finalize(status === 'error' ? { status } : {});
      expect(result.status).toBe(status);
      expect('_crash_baseline' in result).toBe(false);
      expect(JSON.stringify(readFile(store))).not.toContain('r1');
    }
  });
});

describe('the result schema holds failure_evidence to its shape (S16, S28)', () => {
  function failedResult() {
    const store = failedStore();
    store.recordFailureEvidence({ root: ROOT, entry: entry() });
    return store.finalize({});
  }
  const element = { text: 'a', label: null, type: null, bounds: [0, 0, 1, 1] };

  test('is optional, and not required', () => {
    expect(schema.properties.failure_evidence).toBeDefined();
    expect(schema.required).not.toContain('failure_evidence');
  });

  test.each([
    ['crash outside its enum', (r) => { r.failure_evidence.crash = 'maybe'; }],
    ['target_state outside its enum', (r) => { r.failure_evidence.failures[0].target_state = 'hidden'; }],
    ['by outside its enum', (r) => { r.failure_evidence.failures[0].by = 'someone'; }],
    ['301 elements', (r) => { r.failure_evidence.failures[0].elements = Array(301).fill(element); }],
    ['bounds of three numbers', (r) => { r.failure_evidence.failures[0].elements = [{ ...element, bounds: [0, 0, 1] }]; }],
    ['a screen width that is not an integer', (r) => { r.failure_evidence.screen = { width: 1.5, height: 2 }; }],
    ['timed_out not a boolean', (r) => { r.failure_evidence.failures[0].timed_out = 'no'; }],
  ])('refuses %s', (_name, mutate) => {
    const result = failedResult();
    expect(validate(result)).toBe(true);
    mutate(result);
    expect(validate(result)).toBe(false);
  });

  test('accepts 300 elements, null facts and a null target_state', () => {
    const result = failedResult();
    Object.assign(result.failure_evidence, { screen: null, app_in_front: null, app_expected: null, crash: 'unknown' });
    Object.assign(result.failure_evidence.failures[0], { target_state: null, elements: Array(300).fill(element), elements_truncated: true });
    expect(validate(result)).toBe(true);
    result.failure_evidence.failures[0].elements = null;
    expect(validate(result)).toBe(true);
  });
});
