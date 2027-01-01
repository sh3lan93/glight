'use strict';

// ResultStore's optional `redact` (#535): applied once, at the one write, so
// the persisted document never holds a secret, in progress or finalized.

const os = require('os');
const fs = require('fs');
const path = require('path');

const { ResultStore } = require('../../../src/result/store');
const { makeRedactor } = require('../../../src/run/secrets');

const RUN_ID = 'run_20261213_101500';
const tmpRoot = () => fs.mkdtempSync(path.join(os.tmpdir(), 'glight-store-redact-'));
const readFile = (store) => fs.readFileSync(store.file, 'utf8');

describe('ResultStore redact', () => {
  test('in-progress writes and finalize persist no secret, and read the live set', () => {
    const secrets = new Set();
    const { redactDeep } = makeRedactor(secrets);
    const store = new ResultStore({ runId: RUN_ID, scenarioId: 'login', projectRoot: tmpRoot(), redact: redactDeep });
    // Added after the store was made: the redactor reads the set at write time.
    secrets.add('hunter2');
    store.addStep({ step_id: 'tap', status: 'failed', error_message: 'no element matches "hunter2"' });
    store.addObservation({ type: 'state_context', step_id: 'tap', message: 'typed hunter2' });
    store.addAssertion({ step_id: 'tap', assertion_id: 'a1', type: 'text_visible', status: 'failed', expected: 'hi hunter2', message: 'hunter2 not visible' });
    store.captureVariable('greeting', 'welcome hunter2');
    expect(readFile(store)).not.toContain('hunter2');
    expect(readFile(store)).toContain('***');

    const result = store.finalize({});
    const persisted = readFile(store);
    expect(persisted).not.toContain('hunter2');
    expect(persisted).toContain('no element matches \\"***\\"');
    // What finalize returns is the document written: reports and run history read it.
    expect(JSON.stringify(result)).not.toContain('hunter2');
    expect(result.captured_variables.greeting).toBe('welcome ***');
  });

  test('without redact the store writes what it was given', () => {
    const store = new ResultStore({ runId: RUN_ID, scenarioId: 'login', projectRoot: tmpRoot() });
    store.addStep({ step_id: 'tap', status: 'failed', error_message: 'hunter2' });
    expect(readFile(store)).toContain('hunter2');
  });
});

describe('ResultStore redact — adjustments (#617, S22)', () => {
  test('addAdjustment is masked in progress and finalized, and a repeat of a masked entry is still one entry', () => {
    const secrets = new Set(['hunter2']);
    const { redactDeep } = makeRedactor(secrets);
    const projectRoot = tmpRoot();
    const store = new ResultStore({ runId: RUN_ID, scenarioId: 'login', projectRoot, redact: redactDeep });
    store.addAdjustment({ step_id: 'tap', kind: 'first_of_many', message: 'target "hunter2" matched 2 elements; used the first' });
    expect(readFile(store)).not.toContain('hunter2');
    // The next process reads the masked entry back; the same entry again is not a second one.
    const next = new ResultStore({ runId: RUN_ID, scenarioId: 'login', projectRoot, redact: redactDeep });
    next.addAdjustment({ step_id: 'tap', kind: 'first_of_many', message: 'target "hunter2" matched 2 elements; used the first' });
    next.addStep({ step_id: 'opt', status: 'skipped', error_message: 'no element matches "hunter2"' });
    const result = next.finalize({});
    expect(JSON.stringify(result)).not.toContain('hunter2');
    expect(result.adjustments).toHaveLength(2);
    expect(result.adjustments[0].message).toBe('target "***" matched 2 elements; used the first');
  });
});
