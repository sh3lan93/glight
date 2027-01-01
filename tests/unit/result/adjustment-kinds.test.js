'use strict';

// The closed list of adjustment kinds (#617, S33) and the helpers every
// output reads it through.

const {
  ADJUSTMENT_KINDS,
  ADJUSTMENT_BY,
  ADJUSTMENT_VERBS,
  kindRow,
  acceptedKinds,
  adjustmentCounts,
  adjustmentsSentence,
  adjustmentsLabel,
  adjustmentParts,
  adjustmentLine,
  stepAdjustments,
} = require('../../../src/result/adjustment-kinds');

describe('the kinds table', () => {
  test('is the nine kinds, in the order data.adjustments lays out', () => {
    expect(ADJUSTMENT_KINDS.map((row) => row.kind)).toEqual([
      'retried', 'failure_skipped', 'first_of_many', 'reached', 'app_refocused', 'loading_unchecked',
      'read_retried', 'screen_unsettled', 'baseline_recorded',
    ]);
  });

  test('is frozen, row by row', () => {
    expect(Object.isFrozen(ADJUSTMENT_KINDS)).toBe(true);
    for (const row of ADJUSTMENT_KINDS) expect(Object.isFrozen(row)).toBe(true);
    expect(Object.isFrozen(ADJUSTMENT_VERBS)).toBe(true);
  });

  test('says how each kind reaches the agent path, and who records it there', () => {
    const agent = Object.fromEntries(ADJUSTMENT_KINDS.map((r) => [r.kind, [r.agent, r.by]]));
    expect(agent).toEqual({
      retried: ['derived', 'glight'],
      failure_skipped: ['derived', 'glight'],
      first_of_many: ['step', 'agent'],
      reached: ['none', null],
      app_refocused: ['none', null],
      loading_unchecked: ['none', null],
      read_retried: ['none', null],
      screen_unsettled: ['assertion', 'glight'],
      baseline_recorded: ['assertion', 'glight'],
    });
  });

  test('every kind the agent cannot type with --adjustment says where it comes from instead', () => {
    for (const row of ADJUSTMENT_KINDS) {
      if (row.agent === 'derived' || row.agent === 'none') expect(row.refusal).toMatch(/\S/);
    }
  });

  test('`by` is glight or agent', () => {
    expect(ADJUSTMENT_BY).toEqual(['glight', 'agent']);
  });

  test('kindRow answers only the table\'s own kinds', () => {
    expect(kindRow('retried').kind).toBe('retried');
    for (const name of ['bogus', 'constructor', '__proto__', 'toString', '', undefined]) expect(kindRow(name)).toBeNull();
  });

  test('each verb accepts exactly its column', () => {
    expect(acceptedKinds('add-step')).toEqual(['first_of_many']);
    expect(acceptedKinds('add-assertion')).toEqual(['screen_unsettled', 'baseline_recorded']);
    expect(() => acceptedKinds('finalize')).toThrow(/unknown verb/);
  });
});

describe('adjustmentCounts', () => {
  const zeros = {
    total: 0, retried: 0, failure_skipped: 0, first_of_many: 0, reached: 0, app_refocused: 0, loading_unchecked: 0,
    read_retried: 0, screen_unsettled: 0, baseline_recorded: 0,
  };

  test('every key, zeros included, in the table order after total', () => {
    const counts = adjustmentCounts([]);
    expect(counts).toEqual(zeros);
    expect(Object.keys(counts)).toEqual(Object.keys(zeros));
  });

  test('a result with no list reads as none (S21)', () => {
    expect(adjustmentCounts(undefined)).toEqual(zeros);
    expect(adjustmentCounts(null)).toEqual(zeros);
    expect(adjustmentCounts('x')).toEqual(zeros);
  });

  test('counts by kind', () => {
    expect(adjustmentCounts([{ kind: 'retried' }, { kind: 'first_of_many' }, { kind: 'retried' }]))
      .toEqual({ ...zeros, total: 3, retried: 2, first_of_many: 1 });
  });

  test('an entry of no known kind counts in total only', () => {
    expect(adjustmentCounts([{ kind: 'bogus' }, null])).toEqual({ ...zeros, total: 1 });
  });
});

// The count in words every summary shows (--human, the suite rows, the HTML
// badge): singular for one, empty for none.
describe('adjustmentsLabel', () => {
  test.each([[0, ''], [null, ''], [undefined, ''], [1, '1 adjustment'], [2, '2 adjustments'], [-1, '']])('%j reads %j', (n, text) => {
    expect(adjustmentsLabel(n)).toBe(text);
  });
});

describe('adjustmentsSentence', () => {
  test('is empty when nothing was adjusted', () => {
    expect(adjustmentsSentence([])).toBe('');
    expect(adjustmentsSentence(undefined)).toBe('');
  });

  test('names the count and the kinds, in the table order', () => {
    expect(adjustmentsSentence([{ kind: 'first_of_many' }, { kind: 'retried' }]))
      .toBe("2 adjustments were recorded (1 retried, 1 first_of_many); the result's adjustments list each one.");
  });

  test('singular for one', () => {
    expect(adjustmentsSentence([{ kind: 'baseline_recorded' }]))
      .toBe("1 adjustment was recorded (1 baseline_recorded); the result's adjustments list each one.");
  });
});

describe('adjustmentParts / adjustmentLine', () => {
  test('a step entry', () => {
    const entry = { step_id: 'tap_login', assertion_id: null, kind: 'retried', message: 'passed on attempt 2', by: 'glight', attempts: 2 };
    expect(adjustmentParts(entry)).toEqual({
      kind: 'retried', on: 'step tap_login', message: 'passed on attempt 2', agent: false,
    });
    expect(adjustmentLine(entry)).toBe('retried on step tap_login: passed on attempt 2');
  });

  test('an assertion entry names the assertion and its step', () => {
    const entry = { step_id: 'open_item', assertion_id: 'home', kind: 'baseline_recorded', message: 'new baseline', by: 'glight' };
    expect(adjustmentLine(entry)).toBe('baseline_recorded on assertion home (step open_item): new baseline');
  });

  test('an agent entry is marked', () => {
    const entry = { step_id: 's1', assertion_id: null, kind: 'first_of_many', message: 'used the first', by: 'agent' };
    expect(adjustmentParts(entry).agent).toBe(true);
    expect(adjustmentLine(entry)).toBe('first_of_many on step s1: used the first (recorded by the agent)');
  });

  // The reports read a finalized file as written, not one the schema checked
  // (report-context.js): a value that is not a string, number or boolean is
  // never stringified into them.
  test('a malformed entry reads "(unreadable)" where a value is not a string, number or boolean', () => {
    const entry = { step_id: {}, assertion_id: ['a'], kind: { k: 1 }, message: null, by: 5 };
    expect(adjustmentParts(entry)).toEqual({
      kind: '(unreadable)', on: 'assertion (unreadable) (step (unreadable))', message: '(unreadable)', agent: false,
    });
    expect(adjustmentLine(entry)).not.toContain('[object Object]');
    expect(adjustmentLine({ step_id: 7, assertion_id: null, kind: 'retried', message: true })).toBe('retried on step 7: true');
  });
});

describe('stepAdjustments — the one rule for retried and failure_skipped', () => {
  test('a step that passed on a later attempt is retried, with its attempts', () => {
    expect(stepAdjustments({ step_id: 's2', status: 'passed', attempts: 2 })).toEqual([
      { step_id: 's2', assertion_id: null, kind: 'retried', message: 'passed on attempt 2', attempts: 2 },
    ]);
  });

  // --attempts was never refused for a value that is not a whole number. The
  // rule is the flakiness observation's (more than one attempt), and the
  // `attempts` field (integer, at least 2, in the schema) is left out.
  test('a fractional attempts is retried like the flakiness rule, without an attempts field', () => {
    expect(stepAdjustments({ step_id: 's2', status: 'passed', attempts: 2.5 })).toEqual([
      { step_id: 's2', assertion_id: null, kind: 'retried', message: 'passed on attempt 2.5' },
    ]);
    expect(stepAdjustments({ step_id: 's2', status: 'passed', attempts: 1.5 }).map((e) => e.kind)).toEqual(['retried']);
    expect(stepAdjustments({ step_id: 's2', status: 'passed', attempts: Number('x') })).toEqual([]);
  });

  test.each([
    ['passed first time', { status: 'passed', attempts: 1 }],
    ['no attempts', { status: 'passed' }],
    ['failed after 3', { status: 'failed', attempts: 3 }],
    ['errored after 2', { status: 'error', attempts: 2 }],
  ])('%s: no retried', (_name, rec) => {
    expect(stepAdjustments({ step_id: 's', ...rec })).toEqual([]);
  });

  test('a skipped step that carries its error is failure_skipped', () => {
    expect(stepAdjustments({ step_id: 'promo', status: 'skipped', error_message: 'element "Promo" not found' })).toEqual([
      { step_id: 'promo', assertion_id: null, kind: 'failure_skipped', message: 'failed and was skipped: element "Promo" not found' },
    ]);
  });

  test.each([
    ['a condition skip (no error)', { status: 'skipped', error_message: null }],
    ['a blank error', { status: 'skipped', error_message: '   ' }],
    ['a step left to the agent', { status: 'skipped', error_message: 'needs an agent', needs_agent: true }],
    ['a failed step', { status: 'failed', error_message: 'boom' }],
  ])('%s: no failure_skipped', (_name, rec) => {
    expect(stepAdjustments({ step_id: 's', ...rec })).toEqual([]);
  });

  test('a skipped step that had retried before skipping is only failure_skipped', () => {
    expect(stepAdjustments({ step_id: 's', status: 'skipped', attempts: 3, error_message: 'x' }).map((e) => e.kind))
      .toEqual(['failure_skipped']);
  });
});
