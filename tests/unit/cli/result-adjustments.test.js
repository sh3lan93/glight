'use strict';

// #617 part C: an agent that drives the steps itself records what a passing
// run needed through the `glight result` verbs. `retried` and
// `failure_skipped` are derived by the store from the step record; the agent
// types `first_of_many` on add-step and copies the screenshot kinds
// `glight assert` decided onto add-assertion. Every `--adjustment` is parsed
// before the store is touched, so a refused one writes nothing (S24–S28,
// S31, S36).

const fs = require('fs');
const os = require('os');
const path = require('path');

const { handleResultAddStep, handleResultAddAssertion, handleResultFinalize } = require('../../../src/cli');
const { ResultStore } = require('../../../src/result/store');
const { adjustmentsSentence } = require('../../../src/result/adjustment-kinds');
const { exitCodeFor } = require('../../../src/output/envelope');
const { createCliAjv } = require('../../../src/schemas/cli-ajv');

const RESULT_SCHEMA = JSON.parse(fs.readFileSync(path.join(__dirname, '../../../src/schemas/result_schema.json'), 'utf8'));

let root;
let n = 0;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-adjust-verbs-'));
  n += 1;
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const deps = () => ({ resultStoreFactory: (o) => new ResultStore(o), projectRoot: root });
const runIdOf = () => `run_20270101_1200${String(n).padStart(2, '0')}`;
const fileOf = (runId) => path.join(root, '.glight', 'results', `${runId}.json`);
const readFile = (runId) => JSON.parse(fs.readFileSync(fileOf(runId), 'utf8'));

describe('result add-step records adjustments (S24, S25, S26)', () => {
  test('--attempts 2 on a pass records retried with no extra flag, echoed in data.adjustments; flakiness as today', () => {
    const runId = runIdOf();
    const r = handleResultAddStep(deps(), { runId, stepId: 's2', status: 'pass', attempts: '2' });
    expect(r.exitKind).toBe('ok');
    const retried = { step_id: 's2', assertion_id: null, kind: 'retried', message: 'passed on attempt 2', by: 'glight', attempts: 2 };
    expect(r.envelope.data.adjustments).toEqual([retried]);
    // Every other key is unchanged.
    expect(Object.keys(r.envelope.data)).toEqual(['run_id', 'step', 'observations', 'captured_variables', 'adjustments']);
    const saved = readFile(runId);
    expect(saved.adjustments).toEqual([retried]);
    expect(saved.observations).toEqual([
      { type: 'flakiness', step_id: 's2', message: "Step 's2' passed only after 2 attempts; possible flakiness." },
    ]);
  });

  test.each([
    ['--attempts 1', { status: 'pass', attempts: '1' }],
    ['no --attempts', { status: 'pass' }],
    ['--status fail --attempts 3', { status: 'fail', attempts: '3' }],
  ])('%s records no retried', (_name, opts) => {
    const r = handleResultAddStep(deps(), { runId: runIdOf(), stepId: 's2', ...opts });
    expect(r.envelope.data.adjustments).toEqual([]);
  });

  // The flag was never refused for a value that is not a whole number; it
  // still is not. retried follows the flakiness rule exactly, and the
  // `attempts` field (an integer of at least 2 in the schema) is left out
  // rather than written schema-invalid.
  test('--attempts 2.5 is still accepted: retried beside the flakiness observation, no attempts field, a valid file', () => {
    const d = deps();
    const runId = runIdOf();
    const r = handleResultAddStep(d, { runId, scenarioId: 's', stepId: 's2', status: 'pass', attempts: '2.5' });
    expect(r.exitKind).toBe('ok');
    expect(r.envelope.data.adjustments).toEqual([
      { step_id: 's2', assertion_id: null, kind: 'retried', message: 'passed on attempt 2.5', by: 'glight' },
    ]);
    const f = handleResultFinalize(d, { runId, duration: 1 });
    expect(f.exitKind).toBe('ok');
    expect(f.envelope.data.observations.map((o) => o.type)).toEqual(['flakiness']);
    // The adjustments field is schema-valid. (The step's retry_count, 1.5,
    // is not, and was not before #617 either: that is the flag's own gap.)
    const validate = createCliAjv().compile(RESULT_SCHEMA.properties.adjustments);
    expect(validate(f.envelope.data.adjustments)).toBe(true);
  });

  test('--adjustment first_of_many records the message as given (trimmed), by the agent', () => {
    const runId = runIdOf();
    const r = handleResultAddStep(deps(), {
      runId, stepId: 'tap_add', status: 'pass',
      adjustment: ['first_of_many:  target "Add" matched 3 elements; used the first  '],
    });
    expect(r.exitKind).toBe('ok');
    const entry = {
      step_id: 'tap_add', assertion_id: null, kind: 'first_of_many',
      message: 'target "Add" matched 3 elements; used the first', by: 'agent',
    };
    expect(r.envelope.data.adjustments).toEqual([entry]);
    expect(readFile(runId).adjustments).toEqual([entry]);
  });

  test('derived and given in one call: both echoed, derived first; a repeated one is recorded once', () => {
    const runId = runIdOf();
    const spec = 'first_of_many:target "Add" matched 2 elements; used the first';
    const r = handleResultAddStep(deps(), { runId, stepId: 's', status: 'pass', attempts: '3', adjustment: [spec, spec] });
    expect(r.envelope.data.adjustments.map((e) => [e.kind, e.by])).toEqual([['retried', 'glight'], ['first_of_many', 'agent']]);
    expect(readFile(runId).adjustments).toHaveLength(2);
  });

  test('a skipped step with its error records failure_skipped; a condition skip records none (S26)', () => {
    const d = deps();
    const runId = runIdOf();
    const skipped = handleResultAddStep(d, {
      runId, scenarioId: 's', stepId: 'promo', status: 'skipped', errorMessage: 'element "Promo" not found',
    });
    expect(skipped.envelope.data.adjustments).toEqual([{
      step_id: 'promo', assertion_id: null, kind: 'failure_skipped',
      message: 'failed and was skipped: element "Promo" not found', by: 'glight',
    }]);
    const condition = handleResultAddStep(d, { runId, stepId: 'maybe', status: 'skipped' });
    expect(condition.envelope.data.adjustments).toEqual([]);
    const f = handleResultFinalize(d, { runId, duration: 1 });
    expect(f.envelope.data.status).toBe('passed');
    expect(f.envelope.data.adjustments.map((e) => e.kind)).toEqual(['failure_skipped']);
  });
});

describe('--adjustment near misses are refused before anything is written (S27)', () => {
  // A run already in progress, so "nothing written" is byte-equal, not absent.
  const started = () => {
    const d = deps();
    const runId = runIdOf();
    handleResultAddStep(d, { runId, stepId: 'launch', status: 'pass' });
    return { d, runId, before: fs.readFileSync(fileOf(runId), 'utf8') };
  };

  test.each([
    ['(a) an unknown kind', 'bogus:x', /unknown adjustment kind "bogus"/, /accepts --adjustment <kind>:<message> with kind first_of_many\./],
    ['(b) no colon', 'first_of_many', /must be <kind>:<message>/, /with kind first_of_many/],
    ['(c) an empty message', 'first_of_many:  ', /empty message/, /with kind first_of_many/],
    ['(d) retried', 'retried:x', /cannot be given with --adjustment/, /--attempts/],
    ['(e) failure_skipped', 'failure_skipped:x', /cannot be given/, /--status skipped --error-message/],
    ['(f) app_refocused', 'app_refocused:x', /cannot be given/, /cannot happen when the agent drives/],
    ['(f) loading_unchecked', 'loading_unchecked:x', /cannot be given/, /cannot happen when the agent drives/],
    ['(g) reached (#619, S26)', 'reached:x', /cannot be given with --adjustment/, /only glight run scrolls to a target, with run\.auto_reach on/],
    ['(h) a screenshot kind on add-step', 'screen_unsettled:x', /cannot be given/, /belongs to result add-assertion/],
  ])('%s -> invalid_input, exit 3, nothing from the call written', (_name, spec, message, hint) => {
    const { d, runId, before } = started();
    const r = handleResultAddStep(d, {
      runId, stepId: 'tap', status: 'pass', attempts: '2', screenshot: 'shot.png',
      observation: ['state_context:dark mode'], capture: ['order=1'],
      adjustment: ['first_of_many:a good one', spec],
    });
    expect(r.exitKind).toBe('invalid_input');
    expect(exitCodeFor(r.exitKind)).toBe(3);
    expect(r.envelope.error.kind).toBe('invalid_input');
    expect(r.envelope.error.message).toMatch(message);
    expect(r.envelope.hint).toMatch(hint);
    expect(fs.readFileSync(fileOf(runId), 'utf8')).toBe(before);
  });
});

describe('result add-assertion records the screenshot kinds (S28)', () => {
  const screenshotAssertion = (extra = {}) => ({
    stepId: 's4', assertionId: 'a1', type: 'screenshot_match', pass: 'true', message: 'matches', ...extra,
  });

  test.each(['screen_unsettled', 'baseline_recorded'])('%s is recorded on the step and the assertion, by glight', (kind) => {
    const runId = runIdOf();
    const r = handleResultAddAssertion(deps(), { runId, ...screenshotAssertion({ adjustment: [`${kind}:what glight assert said`] }) });
    expect(r.exitKind).toBe('ok');
    const entry = { step_id: 's4', assertion_id: 'a1', kind, message: 'what glight assert said', by: 'glight' };
    expect(r.envelope.data).toEqual({ run_id: runId, assertion: expect.any(Object), adjustments: [entry] });
    expect(readFile(runId).adjustments).toEqual([entry]);
  });

  test('with no --assertion-id the entry carries the id the store assigned, not null', () => {
    const runId = runIdOf();
    const r = handleResultAddAssertion(deps(), {
      runId, ...screenshotAssertion({ assertionId: undefined, adjustment: ['screen_unsettled:still moving'] }),
    });
    const assigned = r.envelope.data.assertion.assertion_id;
    expect(typeof assigned).toBe('string');
    expect(r.envelope.data.adjustments[0].assertion_id).toBe(assigned);
  });

  test('none given: data.adjustments is empty', () => {
    const r = handleResultAddAssertion(deps(), { runId: runIdOf(), ...screenshotAssertion() });
    expect(r.envelope.data.adjustments).toEqual([]);
  });

  test.each([
    ['first_of_many on add-assertion', { adjustment: ['first_of_many:x'] }, /belongs to result add-step/],
    ['retried on add-assertion', { adjustment: ['retried:x'] }, /--attempts/],
    ['another type', { type: 'element_exists', adjustment: ['screen_unsettled:x'] }, /only for --type screenshot_match/],
    ['an unknown kind', { adjustment: ['bogus:x'] }, /unknown adjustment kind/],
  ])('%s -> invalid_input, nothing written', (_name, extra, pattern) => {
    const runId = runIdOf();
    const r = handleResultAddAssertion(deps(), { runId, ...screenshotAssertion(extra) });
    expect(r.exitKind).toBe('invalid_input');
    expect(`${r.envelope.error.message} ${r.envelope.hint}`).toMatch(pattern);
    expect(r.envelope.hint).toMatch(/with kind screen_unsettled, baseline_recorded\./);
    expect(fs.existsSync(fileOf(runId))).toBe(false);
  });
});

describe('who recorded each entry on the agent path (S36)', () => {
  test('retried, failure_skipped and the screenshot kinds are glight; first_of_many is the agent; --adjustment cannot set by', () => {
    const d = deps();
    const runId = runIdOf();
    handleResultAddStep(d, { runId, stepId: 'a', status: 'pass', attempts: '2', adjustment: ['first_of_many:by:glight'] });
    handleResultAddStep(d, { runId, stepId: 'b', status: 'skipped', errorMessage: 'gone' });
    handleResultAddAssertion(d, {
      runId, stepId: 'b', assertionId: 'shot', type: 'screenshot_match', pass: 'true',
      adjustment: ['screen_unsettled:moving', 'baseline_recorded:new'],
    });
    const byKind = Object.fromEntries(readFile(runId).adjustments.map((e) => [e.kind, e.by]));
    expect(byKind).toEqual({
      retried: 'glight', first_of_many: 'agent', failure_skipped: 'glight', screen_unsettled: 'glight', baseline_recorded: 'glight',
    });
    // A message that looks like a `by` is only a message.
    expect(readFile(runId).adjustments.find((e) => e.kind === 'first_of_many').message).toBe('by:glight');
  });
});

describe('result finalize writes the list and names it in the hint (S31)', () => {
  test('(a) two adjustments: in the result and the data, and the hint uses the shared sentence', () => {
    const d = deps();
    const runId = runIdOf();
    handleResultAddStep(d, { runId, scenarioId: 's', stepId: 'a', status: 'pass', attempts: '2', adjustment: ['first_of_many:the first of 2'] });
    const f = handleResultFinalize(d, { runId, duration: 1 });
    expect(f.exitKind).toBe('ok');
    expect(f.envelope.data.status).toBe('passed');
    expect(f.envelope.data.adjustments.map((e) => e.kind)).toEqual(['retried', 'first_of_many']);
    expect(readFile(runId).adjustments).toEqual(f.envelope.data.adjustments);
    const sentence = adjustmentsSentence(f.envelope.data.adjustments);
    expect(sentence).toBe("2 adjustments were recorded (1 retried, 1 first_of_many); the result's adjustments list each one.");
    expect(f.envelope.hint).toBe(sentence);
  });

  test('(b) none: adjustments is [] and the hint says nothing of them', () => {
    const d = deps();
    const runId = runIdOf();
    handleResultAddStep(d, { runId, scenarioId: 's', stepId: 'a', status: 'pass' });
    const f = handleResultFinalize(d, { runId, duration: 1 });
    expect(f.exitKind).toBe('ok');
    expect(f.envelope.data.adjustments).toEqual([]);
    expect(readFile(runId).adjustments).toEqual([]);
    expect(f.envelope.hint == null).toBe(true);
  });

  test('a failed run keeps its hint; its adjustments stay in the data', () => {
    const d = deps();
    const runId = runIdOf();
    handleResultAddStep(d, { runId, scenarioId: 's', stepId: 'a', status: 'pass', attempts: '2' });
    handleResultAddStep(d, { runId, stepId: 'b', status: 'fail', errorMessage: 'no' });
    const f = handleResultFinalize(d, { runId, duration: 1 });
    expect(f.exitKind).toBe('test_failed');
    expect(f.envelope.hint).not.toMatch(/adjustment/);
    expect(f.envelope.data.adjustments.map((e) => e.kind)).toEqual(['retried']);
  });
});
