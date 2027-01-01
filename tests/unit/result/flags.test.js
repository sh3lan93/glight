'use strict';

const {
  OBSERVATION_TYPES,
  parseObservation,
  parseCapture,
  parseAssertionVerdict,
  parseSimilarityScore,
  JUDGES,
  RUN_STATUSES,
  parseRunStatus,
  parseStepStatus,
  stepStatus,
  parseAdjustment,
} = require('../../../src/result/flags');
const { kindRow, acceptedKinds } = require('../../../src/result/adjustment-kinds');

// #342: Object.prototype keys are unknown values, not inherited members.
describe('prototype keys are unknown (#342)', () => {
  test.each(['constructor', '__proto__', 'toString'])('%j', (raw) => {
    expect(parseStepStatus(raw).error).toMatch(/unknown --status/);
    expect(() => stepStatus(raw)).toThrow(/unknown step status "/);
    expect(parseAssertionVerdict(raw).error).toMatch(/--pass must be/);
  });
});

describe('parseObservation', () => {
  test('splits <type>:<message>', () => {
    expect(parseObservation('regression:logo is gone').value)
      .toEqual({ type: 'regression', message: 'logo is gone' });
  });

  test('keeps colons inside the message (splits on the FIRST colon only)', () => {
    expect(parseObservation('state_context:dark mode: reference was light').value)
      .toEqual({ type: 'state_context', message: 'dark mode: reference was light' });
  });

  test('rejects an unknown type', () => {
    expect(parseObservation('typo:something').error).toMatch(/unknown observation type "typo"/);
  });

  test('rejects a spec with no colon', () => {
    expect(parseObservation('regression').error).toMatch(/<type>:<message>/);
  });

  test('rejects an empty message', () => {
    expect(parseObservation('regression:   ').error).toMatch(/empty message/);
  });

  test('exposes exactly the three schema observation types', () => {
    expect(OBSERVATION_TYPES).toEqual(['regression', 'flakiness', 'state_context']);
  });
});

describe('parseCapture', () => {
  test('splits <name>=<value>', () => {
    expect(parseCapture('order_id=A-1729').value).toEqual({ name: 'order_id', value: 'A-1729' });
  });

  test('keeps = inside the value', () => {
    expect(parseCapture('token=abc=def').value).toEqual({ name: 'token', value: 'abc=def' });
  });

  test('preserves an empty value (a legitimately empty captured field)', () => {
    expect(parseCapture('note=').value).toEqual({ name: 'note', value: '' });
  });

  test('rejects a spec with no =', () => {
    expect(parseCapture('order_id').error).toMatch(/<name>=<value>/);
  });

  test('rejects an empty name', () => {
    expect(parseCapture('=x').error).toMatch(/empty variable name/);
  });
});

describe('parseAssertionVerdict (#275, B3)', () => {
  test('JUDGES is what an agent may claim: never mauto', () => {
    expect(JUDGES).toEqual(['agent', 'none']);
  });

  // [--pass, --judge] -> { status, judge } as a unit (plan decision 2). `judge`
  // is undefined for "no claim", never null.
  test.each([
    ['true', undefined, { status: 'passed', judge: undefined }],
    ['false', undefined, { status: 'failed', judge: undefined }],
    ['true', 'agent', { status: 'passed', judge: { by: 'agent' } }],
    ['false', 'agent', { status: 'failed', judge: { by: 'agent' } }],
    ['pending', undefined, { status: 'needs_agent', judge: { by: 'none' } }],
    ['pending', 'none', { status: 'needs_agent', judge: { by: 'none' } }],
  ])('--pass %p --judge %p records %p', (pass, judge, value) => {
    const r = parseAssertionVerdict(pass, judge);
    expect(r).toEqual({ value });
    if (value.judge === undefined) expect(r.value.judge).toBeUndefined();
  });

  test.each(['yes', 'TRUE', '', 'needs_agent', undefined])('rejects --pass %p, naming the flag and the choices', (raw) => {
    expect(parseAssertionVerdict(raw).error).toMatch(/--pass must be true \| false \| pending/);
  });

  test('--judge agent with pending is refused: an agent that judged has a verdict', () => {
    expect(parseAssertionVerdict('pending', 'agent').error).toMatch(/--judge agent needs a verdict/);
  });

  test.each(['true', 'false'])('--judge none with a decided verdict (%p) is refused', (pass) => {
    expect(parseAssertionVerdict(pass, 'none').error).toMatch(/--judge none means nobody decided/);
  });

  test.each(['mauto', 'Agent', ''])('rejects --judge %p', (raw) => {
    expect(parseAssertionVerdict('true', raw).error).toMatch(/--judge must be agent \| none/);
  });
});

describe('parseRunStatus', () => {
  test('accepts incomplete (#275)', () => {
    expect(parseRunStatus('incomplete')).toEqual({ value: 'incomplete' });
    expect(RUN_STATUSES).toContain('incomplete');
  });
});

describe('parseSimilarityScore (#281)', () => {
  test('absent records nothing', () => {
    expect(parseSimilarityScore(undefined)).toEqual({ value: null });
  });
  test.each([['0', 0], ['1', 1], ['0.75', 0.75]])('%p -> %p', (raw, value) => {
    expect(parseSimilarityScore(raw)).toEqual({ value });
  });
  test.each([['1.5'], ['-0.1'], ['abc'], ['']])('%p is refused with the flag named', (raw) => {
    expect(parseSimilarityScore(raw)).toEqual({ error: `--similarity-score must be a number from 0 to 1 (got "${raw}")` });
  });
});

// `--adjustment <kind>:<message>` (#617, S25, S27, S28): read from the kinds
// table, refused with a hint per reason.
describe('parseAdjustment', () => {
  test('splits on the first colon only, trims, and takes `by` from the table', () => {
    expect(parseAdjustment('first_of_many: target "Add" matched 3 elements: used the first ', 'add-step')).toEqual({
      value: { kind: 'first_of_many', message: 'target "Add" matched 3 elements: used the first', by: 'agent' },
    });
  });

  test.each(['screen_unsettled', 'baseline_recorded'])('add-assertion takes %s on a screenshot_match, recorded by glight', (kind) => {
    expect(parseAdjustment(`${kind}:still moving`, 'add-assertion', { assertionType: 'screenshot_match' })).toEqual({
      value: { kind, message: 'still moving', by: 'glight' },
    });
  });

  const refused = (spec, verb = 'add-step', opts) => {
    const r = parseAdjustment(spec, verb, opts);
    expect(r.value).toBeUndefined();
    expect(typeof r.error).toBe('string');
    expect(typeof r.hint).toBe('string');
    return r;
  };

  test('(a) an unknown kind names the kinds the verb accepts', () => {
    const r = refused('bogus:x');
    expect(r.error).toBe('unknown adjustment kind "bogus"');
    expect(r.hint).toMatch(/add-step accepts --adjustment <kind>:<message> with kind first_of_many\./);
  });

  test.each(['constructor:x', '__proto__:x', 'toString:x'])('%p is an unknown kind (#342)', (spec) => {
    expect(refused(spec).error).toMatch(/^unknown adjustment kind/);
  });

  test('(b) no colon', () => {
    expect(refused('first_of_many').error).toBe('--adjustment "first_of_many" must be <kind>:<message>');
  });

  test('(c) an empty message', () => {
    expect(refused('first_of_many:  ').error).toBe('--adjustment "first_of_many:  " has an empty message');
  });

  test('(d) retried points to --attempts', () => {
    const r = refused('retried:x');
    expect(r.error).toBe('adjustment kind "retried" cannot be given with --adjustment');
    expect(r.hint).toMatch(/--attempts/);
    expect(r.hint).toMatch(/first_of_many/);
  });

  test('(e) failure_skipped points to --status skipped --error-message', () => {
    expect(refused('failure_skipped:x').hint).toMatch(/--status skipped --error-message/);
  });

  test.each(['app_refocused', 'loading_unchecked'])('(f) %s cannot happen when the agent drives', (kind) => {
    expect(refused(`${kind}:x`).hint).toMatch(/cannot happen when the agent drives/);
  });

  // #619, S26: only glight run reaches an off-screen target, so an agent
  // cannot claim it did.
  test('(g) reached cannot happen when the agent drives, and add-step does not list it', () => {
    const r = refused('reached:x');
    expect(r.error).toBe('adjustment kind "reached" cannot be given with --adjustment');
    expect(r.hint).toContain(kindRow('reached').refusal);
    expect(kindRow('reached').refusal).toBe(
      'reached cannot happen when the agent drives: only glight run scrolls to a target, with run.auto_reach on');
    expect(acceptedKinds('add-step')).not.toContain('reached');
    expect(acceptedKinds('add-assertion')).not.toContain('reached');
  });

  test.each(['screen_unsettled', 'baseline_recorded'])('(h) %s on add-step belongs to add-assertion', (kind) => {
    const r = refused(`${kind}:x`);
    expect(r.hint).toMatch(/belongs to result add-assertion/);
  });

  test('a step kind on add-assertion belongs to add-step', () => {
    const r = refused('first_of_many:x', 'add-assertion', { assertionType: 'screenshot_match' });
    expect(r.hint).toMatch(/belongs to result add-step/);
    expect(r.hint).toMatch(/screen_unsettled, baseline_recorded/);
  });

  test('derived kinds are refused on add-assertion too', () => {
    expect(refused('retried:x', 'add-assertion', { assertionType: 'screenshot_match' }).hint).toMatch(/--attempts/);
  });

  test.each([['text_visible'], [undefined]])('add-assertion refuses every kind when --type is %p', (assertionType) => {
    const r = refused('screen_unsettled:x', 'add-assertion', { assertionType });
    expect(r.error).toMatch(/only for --type screenshot_match/);
  });

  test('an unknown verb is a caller bug', () => {
    expect(() => parseAdjustment('first_of_many:x', 'finalize')).toThrow(/unknown verb/);
  });
});
