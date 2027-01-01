'use strict';

// `glight scenario compare --human` (#620): one line per entry, three sections.

const { renderCompareHuman } = require('../../../src/output/compare-human');
const { ok } = require('../../../src/output/envelope');

test('no changes', () => {
  expect(renderCompareHuman(ok({ kind: 'scenario', steps_changed: [], checks_changed: [], checks_added: [] }))).toBe('no changes');
});

test('every entry kind on its own line, in its section', () => {
  const envelope = ok({
    kind: 'scenario',
    steps_changed: [
      { step_id: 'x', parent_id: 'p2', change: 'moved', from_parent_id: 'p1' },
      { step_id: 'y', parent_id: null, change: 'moved', from_parent_id: 'flow' },
      { step_id: 'z', parent_id: 'flow', change: 'edited', fields: ['target', 'with'] },
      { step_id: 'gone', parent_id: null, change: 'removed' },
    ],
    checks_changed: [
      { step_id: 'x', parent_id: 'p2', assertion_id: null, change: 'easier_to_skip', fields: ['condition'], ancestor_id: 'p2' },
      { step_id: 'z', parent_id: 'flow', assertion_id: null, change: 'easier_to_skip', fields: ['optional'] },
      { step_id: null, parent_id: null, assertion_id: 'assert_total', change: 'edited', fields: ['expected_value'] },
      { step_id: null, parent_id: null, assertion_id: 'assert_saved', change: 'removed' },
    ],
    checks_added: [{ assertion_id: 'assert_banner' }],
  }, '4 step change(s), 4 check change(s), 1 check(s) added');
  expect(renderCompareHuman(envelope).split('\n')).toEqual([
    'ok: 4 step change(s), 4 check change(s), 1 check(s) added',
    'Steps changed:',
    '  moved step x under p2 from p1',
    '  moved step y from flow',
    '  edited step z under flow (target, with)',
    '  removed step gone',
    'Checks changed:',
    '  easier_to_skip step x under p2 by its ancestor p2 (condition)',
    '  easier_to_skip step z under flow (optional)',
    '  edited assertion assert_total (expected_value)',
    '  removed assertion assert_saved',
    'Checks added:',
    '  assertion assert_banner',
  ]);
});

test('a move from the top level says so', () => {
  const envelope = ok({
    kind: 'scenario',
    steps_changed: [{ step_id: 'x', parent_id: 'p', change: 'moved', from_parent_id: null }],
    checks_changed: [],
    checks_added: [],
  }, '1 step change(s), 0 check change(s), 0 check(s) added');
  expect(renderCompareHuman(envelope)).toContain('  moved step x under p from the top level');
});
