'use strict';

// The one line the reports show for a result's failure_evidence (#618, S25,
// S26, S43): its wording, what it reads when a fact is missing, and that it
// never carries text from the element list.

const { evidenceLine } = require('../../../src/result/failure-evidence');
const { adjustmentLine } = require('../../../src/result/adjustment-kinds');

const entry = (over = {}) => ({
  step_id: 'tap_checkout', assertion_id: null, by: 'glight', timed_out: false, target_state: 'not_listed',
  elements: [{ text: 'SECRET-ELEMENT-TEXT', label: 'SECRET-ELEMENT-LABEL', type: 'button', bounds: [0, 0, 10, 10] }],
  elements_truncated: false, ...over,
});
const evidence = (over = {}) => ({
  screen: { width: 1080, height: 2400 }, app_in_front: 'com.example.app', app_expected: 'com.example.app', crash: 'none',
  failures: [entry()], ...over,
});

describe('evidenceLine (#618)', () => {
  test('the plan\'s example, word for word', () => {
    expect(evidenceLine(evidence())).toBe(
      'failure evidence: screen 1080x2400; app in front com.example.app (expected com.example.app); crash none; tap_checkout: not_listed'
    );
  });

  test('an assertion is named as an adjustment names it, a timeout says so, and entries join with "; "', () => {
    const line = evidenceLine(evidence({
      crash: 'found',
      failures: [
        entry({ step_id: 'open_cart', assertion_id: 'cart_shows', target_state: 'off_screen' }),
        entry({ timed_out: true, target_state: null }),
      ],
    }));
    expect(line).toBe(
      'failure evidence: screen 1080x2400; app in front com.example.app (expected com.example.app); crash found; ' +
      'assertion cart_shows (step open_cart): off_screen; tap_checkout: target not checked, timed out'
    );
  });

  test('an entry the agent recorded ends with the words adjustmentLine uses, and only that entry (S43)', () => {
    const suffix = adjustmentLine({ step_id: 's', assertion_id: null, kind: 'k', message: 'm', by: 'agent' })
      .slice(adjustmentLine({ step_id: 's', assertion_id: null, kind: 'k', message: 'm', by: 'glight' }).length);
    expect(suffix).toBe(' (recorded by the agent)');
    const line = evidenceLine(evidence({ failures: [entry({ step_id: 'a' }), entry({ step_id: 'b', by: 'agent' })] }));
    expect(line.endsWith(`b: not_listed${suffix}`)).toBe(true);
    expect(line).toContain(`a: not_listed; b:`);
    expect(evidenceLine(evidence())).not.toContain(suffix);
  });

  test('missing facts read unknown', () => {
    expect(evidenceLine(evidence({ screen: null, app_in_front: null, app_expected: null, crash: 'unknown' }))).toBe(
      'failure evidence: screen unknown; app in front unknown (expected unknown); crash unknown; tap_checkout: not_listed'
    );
  });

  test('a value a report cannot print reads "(unreadable)", as an adjustment\'s does', () => {
    const line = evidenceLine(evidence({
      screen: { width: { x: 1 }, height: 2400 }, app_in_front: ['a'], crash: 7,
      failures: [entry({ step_id: { id: 'x' }, target_state: ['on_screen'] })],
    }));
    expect(line).toBe(
      'failure evidence: screen (unreadable)x2400; app in front (unreadable) (expected com.example.app); crash 7; (unreadable): (unreadable)'
    );
  });

  test('never any text from the element list', () => {
    const line = evidenceLine(evidence({ failures: [entry(), entry({ by: 'agent', assertion_id: 'x' })] }));
    expect(line).not.toMatch(/SECRET-ELEMENT|button/);
  });

  test.each([
    ['absent', undefined],
    ['null', null],
    ['a string', 'failure'],
    ['an array', [evidence()]],
  ])('%s evidence renders no line', (_label, value) => {
    expect(evidenceLine(value)).toBe('');
  });

  test('a list of failures that is not a list, or holds non-objects, drops what it cannot read', () => {
    expect(evidenceLine(evidence({ failures: 'x' }))).toBe(
      'failure evidence: screen 1080x2400; app in front com.example.app (expected com.example.app); crash none'
    );
    expect(evidenceLine(evidence({ failures: [null, 3, entry()] }))).toMatch(/; crash none; tap_checkout: not_listed$/);
  });
});
