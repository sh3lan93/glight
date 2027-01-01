'use strict';

// The pure diff behind `glight scenario compare` (#620): two authored
// documents in, three lists out (steps_changed, checks_changed,
// checks_added), or the first duplicate id either file uses.

const { compareDocs } = require('../../../src/scenario/compare');

const step = (id, extra = {}) => ({ id, action: 'tap', target: id, description: id, ...extra });
const assertion = (id, afterStep, extra = {}) => ({
  id, after_step: afterStep, type: 'element_text', description: id, element_description: 'Total', expected_value: '10', ...extra,
});

const scenario = (steps, assertions = [], root = {}) => ({
  $schema_version: '2.2',
  scenario_id: 'checkout',
  name: 'Checkout',
  description: 'd',
  platform: 'android',
  app_package: 'com.example.app',
  metadata: { app_version: 'debug', environment: 'ci' },
  steps,
  assertions,
  ...root,
});

const clone = (doc) => JSON.parse(JSON.stringify(doc));

const BASE = () => scenario(
  [step('open_cart'), step('tap_save'), step('tap_pay')],
  [assertion('assert_total', 'tap_pay'), assertion('assert_saved', 'tap_save')]
);

function diff(before, after) {
  const r = compareDocs(before, after);
  expect(r.duplicate).toBeUndefined();
  return r.changes;
}

const EMPTY = { steps_changed: [], checks_changed: [], checks_added: [] };

describe('S1: identical files', () => {
  test('the same document gives three empty lists', () => {
    expect(diff(BASE(), BASE())).toEqual(EMPTY);
  });

  test('key order and whitespace do not count', () => {
    const before = BASE();
    // Every object's keys reversed, deep, and the text re-indented.
    const reverseKeys = (v) => {
      if (Array.isArray(v)) return v.map(reverseKeys);
      if (v && typeof v === 'object') {
        return Object.fromEntries(Object.keys(v).reverse().map((k) => [k, reverseKeys(v[k])]));
      }
      return v;
    };
    const after = JSON.parse(JSON.stringify(reverseKeys(before), null, 4));
    expect(Object.keys(after)).toEqual(Object.keys(before).reverse());
    expect(diff(before, after)).toEqual(EMPTY);
  });
});

describe('S2-S5: steps added, removed, edited, renamed', () => {
  test('S2: one added step, later steps shifting position are not reported', () => {
    const after = BASE();
    after.steps.splice(1, 0, step('dismiss_keyboard_1', { action: 'dismiss_keyboard', target: undefined }));
    delete after.steps[1].target;
    expect(diff(BASE(), after)).toEqual({
      ...EMPTY, steps_changed: [{ step_id: 'dismiss_keyboard_1', parent_id: null, change: 'added' }],
    });
  });

  test('S3: one removed step', () => {
    const after = BASE();
    after.steps.splice(1, 1);
    after.assertions = after.assertions.filter((a) => a.id !== 'assert_saved');
    const before = BASE();
    before.assertions = before.assertions.filter((a) => a.id !== 'assert_saved');
    expect(diff(before, after)).toEqual({
      ...EMPTY, steps_changed: [{ step_id: 'tap_save', parent_id: null, change: 'removed' }],
    });
  });

  test.each([
    ['a scalar field', (s) => { s.target = 'Save changes'; }, ['target']],
    ['an object field', (s) => { s.wait_config = { timeout_ms: 2000 }; }, ['wait_config']],
    ['an array field', (s) => { s.tags = ['a', 'b']; }, ['tags']],
    ['two fields', (s) => { s.target = 'Save changes'; s.description = 'new'; }, ['description', 'target']],
  ])('S4: %s edited', (_label, edit, fields) => {
    const before = BASE();
    before.steps[1].wait_config = { timeout_ms: 1000 };
    before.steps[1].tags = ['a'];
    const after = clone(before);
    edit(after.steps[1]);
    expect(diff(before, after)).toEqual({
      ...EMPTY, steps_changed: [{ step_id: 'tap_save', parent_id: null, change: 'edited', fields }],
    });
  });

  test('S5: a renamed step id is removed plus added', () => {
    const before = BASE();
    const after = BASE();
    after.steps[1].id = 'tap_save_changes';
    after.assertions[1].after_step = 'tap_save_changes';
    const changes = diff(before, after);
    expect(changes.steps_changed).toEqual([
      { step_id: 'tap_save_changes', parent_id: null, change: 'added' },
      { step_id: 'tap_save', parent_id: null, change: 'removed' },
    ]);
  });
});

describe('S6: nested sub_steps', () => {
  const nested = () => scenario([
    step('open_cart'),
    step('checkout_flow', { sub_steps: [step('tap_address'), step('tap_card'), step('tap_confirm')] }),
  ]);

  test('one level: each changed sub-step has its own entry, the parent none', () => {
    const before = nested();
    const after = nested();
    const subs = after.steps[1].sub_steps;
    subs[0].target = 'Address';
    subs.splice(1, 1);
    subs.push(step('tap_terms'));
    expect(diff(before, after)).toEqual({
      ...EMPTY,
      steps_changed: [
        { step_id: 'tap_address', parent_id: 'checkout_flow', change: 'edited', fields: ['target'] },
        { step_id: 'tap_terms', parent_id: 'checkout_flow', change: 'added' },
        { step_id: 'tap_card', parent_id: 'checkout_flow', change: 'removed' },
      ],
    });
  });

  test('two levels: the inner change is located under its own parent, no ancestor is edited', () => {
    const deep = () => scenario([
      step('checkout_flow', { sub_steps: [step('card_flow', { sub_steps: [step('type_number'), step('type_cvv')] })] }),
    ]);
    const before = deep();
    const after = deep();
    const inner = after.steps[0].sub_steps[0].sub_steps;
    inner[1].target = 'CVV';
    inner.push(step('tap_done'));
    expect(diff(before, after).steps_changed).toEqual([
      { step_id: 'type_cvv', parent_id: 'card_flow', change: 'edited', fields: ['target'] },
      { step_id: 'tap_done', parent_id: 'card_flow', change: 'added' },
    ]);
  });
});

describe('S7: ids and other root fields are not compared', () => {
  test('a repair copy differing only in scenario_id', () => {
    const after = BASE();
    after.scenario_id = 'checkout_repair';
    expect(diff(BASE(), after)).toEqual(EMPTY);
  });

  test('two subscenarios differing only in subscenario_id', () => {
    const sub = (id) => ({ $schema_version: '2.2', subscenario_id: id, steps: [step('tap_sign_in')], assertions: [] });
    expect(diff(sub('login'), sub('login_repair'))).toEqual(EMPTY);
  });

  test('name, description, preconditions, variables, metadata, tags are in no list', () => {
    const after = BASE();
    Object.assign(after, {
      name: 'Other', description: 'other', preconditions: ['x'], variables: { v: { type: 'string', description: 'v' } },
      metadata: { app_version: '2', environment: 'prod' }, tags: ['t'], app_package: 'com.other', platform: 'ios',
    });
    expect(diff(BASE(), after)).toEqual(EMPTY);
  });
});

describe('S8-S10: assertions', () => {
  test('S8: a removed assertion', () => {
    const after = BASE();
    after.assertions.splice(0, 1);
    expect(diff(BASE(), after)).toEqual({
      ...EMPTY,
      checks_changed: [{ step_id: null, parent_id: null, assertion_id: 'assert_total', change: 'removed' }],
    });
  });

  test.each([
    ['its expected value', (a) => { a.expected_value = '12'; }, ['expected_value']],
    ['its after_step', (a) => { a.after_step = 'tap_save'; }, ['after_step']],
    ['its type', (a) => { a.type = 'element_exists'; delete a.expected_value; }, ['expected_value', 'type']],
  ])('S9: an assertion edited in %s', (_label, edit, fields) => {
    const after = BASE();
    edit(after.assertions[0]);
    expect(diff(BASE(), after)).toEqual({
      ...EMPTY,
      checks_changed: [{ step_id: null, parent_id: null, assertion_id: 'assert_total', change: 'edited', fields }],
    });
  });

  test('the order of the assertions array is not compared', () => {
    const after = BASE();
    after.assertions.reverse();
    expect(diff(BASE(), after)).toEqual(EMPTY);
  });

  test('S10: an added assertion is in checks_added only', () => {
    const after = BASE();
    after.assertions.push(assertion('assert_banner', 'open_cart'));
    expect(diff(BASE(), after)).toEqual({ ...EMPTY, checks_added: [{ assertion_id: 'assert_banner' }] });
  });

  test('S10: a renamed assertion is one removed and one added', () => {
    const after = BASE();
    after.assertions[0].id = 'assert_grand_total';
    expect(diff(BASE(), after)).toEqual({
      ...EMPTY,
      checks_changed: [{ step_id: null, parent_id: null, assertion_id: 'assert_total', change: 'removed' }],
      checks_added: [{ assertion_id: 'assert_grand_total' }],
    });
  });
});

const skipEntry = (stepId, fields, parentId = null) => ({
  step_id: stepId, parent_id: parentId, assertion_id: null, change: 'easier_to_skip', fields,
});
const editEntry = (stepId, fields, parentId = null) => ({ step_id: stepId, parent_id: parentId, change: 'edited', fields });

function editPay(beforeExtra, afterExtra) {
  const before = BASE();
  Object.assign(before.steps[2], beforeExtra);
  const after = BASE();
  Object.assign(after.steps[2], afterExtra);
  return diff(before, after);
}

describe('S11-S13: a step made easier to skip', () => {
  test.each([
    ['absent', {}],
    ['false', { optional: false }],
  ])('S11: optional from %s to true', (_label, beforeExtra) => {
    expect(editPay(beforeExtra, { optional: true })).toEqual({
      ...EMPTY, steps_changed: [editEntry('tap_pay', ['optional'])], checks_changed: [skipEntry('tap_pay', ['optional'])],
    });
  });

  test.each([
    ['absent', {}],
    ['fail', { on_failure: 'fail' }],
    ['retry', { on_failure: 'retry', retry_policy: { max_attempts: 3 } }],
  ])('S12: on_failure from %s to skip', (_label, beforeExtra) => {
    const changes = editPay(beforeExtra, { on_failure: 'skip' });
    expect(changes.checks_changed).toEqual([skipEntry('tap_pay', ['on_failure'])]);
    expect(changes.steps_changed).toHaveLength(1);
    expect(changes.steps_changed[0]).toMatchObject({ step_id: 'tap_pay', change: 'edited' });
    expect(changes.steps_changed[0].fields).toContain('on_failure');
  });

  test('S13: a new condition', () => {
    expect(editPay({}, { condition: { type: 'element_visible', element_description: 'Pay' } })).toEqual({
      ...EMPTY, steps_changed: [editEntry('tap_pay', ['condition'])], checks_changed: [skipEntry('tap_pay', ['condition'])],
    });
  });

  test('two fields at once are one entry naming both', () => {
    expect(editPay({}, { optional: true, on_failure: 'skip' }).checks_changed)
      .toEqual([skipEntry('tap_pay', ['on_failure', 'optional'])]);
  });
});

describe('S14: stricter or neutral changes are not easier to skip', () => {
  test.each([
    ['optional true -> false', { optional: true }, { optional: false }, ['optional']],
    ['optional true -> removed', { optional: true }, {}, ['optional']],
    ['on_failure skip -> fail', { on_failure: 'skip' }, { on_failure: 'fail' }, ['on_failure']],
    ['on_failure fail -> retry', { on_failure: 'fail' }, { on_failure: 'retry', retry_policy: { max_attempts: 3 } }, ['on_failure', 'retry_policy']],
    ['condition removed', { condition: { type: 'element_visible', element_description: 'Pay' } }, {}, ['condition']],
    ['explicit optional: false added', {}, { optional: false }, ['optional']],
    ['explicit on_failure: fail added', {}, { on_failure: 'fail' }, ['on_failure']],
    ['already optional, target edited', { optional: true }, { optional: true, target: 'Pay now' }, ['target']],
  ])('%s', (_label, beforeExtra, afterExtra, fields) => {
    expect(editPay(beforeExtra, afterExtra)).toEqual({ ...EMPTY, steps_changed: [editEntry('tap_pay', fields)] });
  });
});

describe('S15: an existing condition edited', () => {
  test.each([
    ['its value', { type: 'variable_value', variable_name: 'v', operator: '==', value: 'a' }, { type: 'variable_value', variable_name: 'v', operator: '==', value: 'b' }],
    ['its type', { type: 'element_visible', element_description: 'Pay' }, { type: 'device_property', property: 'platform', operator: '==', value: 'android' }],
  ])('%s', (_label, c1, c2) => {
    expect(editPay({ condition: c1 }, { condition: c2 })).toEqual({
      ...EMPTY, steps_changed: [editEntry('tap_pay', ['condition'])], checks_changed: [skipEntry('tap_pay', ['condition'])],
    });
  });

  test('the same condition with its keys reordered is no change', () => {
    expect(editPay(
      { condition: { type: 'element_visible', element_description: 'Pay' } },
      { condition: { element_description: 'Pay', type: 'element_visible' } }
    )).toEqual(EMPTY);
  });
});

describe('S16: easier to skip inside sub_steps and on a call', () => {
  test('a nested sub-step made optional is located under its parent', () => {
    const doc = () => scenario([step('flow', { sub_steps: [step('inner', { sub_steps: [step('leaf')] })] })]);
    const before = doc();
    const after = doc();
    after.steps[0].sub_steps[0].sub_steps[0].optional = true;
    expect(diff(before, after).checks_changed).toEqual([skipEntry('leaf', ['optional'], 'inner')]);
  });

  test('a run_scenario call given on_failure: skip', () => {
    const call = { id: 'sign_in', action: 'run_scenario', subscenario: 'login', description: 'Sign in' };
    const before = scenario([call]);
    const after = scenario([{ ...call, on_failure: 'skip' }]);
    expect(diff(before, after).checks_changed).toEqual([skipEntry('sign_in', ['on_failure'])]);
  });
});

describe('S17: a removed step with its assertion', () => {
  test('both show up', () => {
    const after = BASE();
    after.steps.splice(1, 1);
    after.assertions = after.assertions.filter((a) => a.id !== 'assert_saved');
    expect(diff(BASE(), after)).toEqual({
      ...EMPTY,
      steps_changed: [{ step_id: 'tap_save', parent_id: null, change: 'removed' }],
      checks_changed: [{ step_id: null, parent_id: null, assertion_id: 'assert_saved', change: 'removed' }],
    });
  });
});

describe('S18: two subscenario files follow the same rules', () => {
  test('an edit, an optional step and a removed assertion', () => {
    const sub = () => ({
      $schema_version: '2.2',
      subscenario_id: 'login',
      steps: [step('type_email'), step('tap_sign_in'), step('dismiss_promo')],
      assertions: [assertion('signed_in', 'tap_sign_in')],
    });
    const before = sub();
    const after = sub();
    after.steps[0].target = 'Email address';
    after.steps[2].optional = true;
    after.assertions = [];
    expect(diff(before, after)).toEqual({
      steps_changed: [editEntry('type_email', ['target']), editEntry('dismiss_promo', ['optional'])],
      checks_changed: [
        skipEntry('dismiss_promo', ['optional']),
        { step_id: null, parent_id: null, assertion_id: 'signed_in', change: 'removed' },
      ],
      checks_added: [],
    });
  });
});

describe('S28: moved steps', () => {
  const abc = () => scenario([step('a'), step('b'), step('c')]);
  const moves = (changes) => changes.steps_changed.filter((e) => e.change === 'moved');

  test('(a) a, b, c -> a, c, b: the smallest set, one moved entry', () => {
    const after = abc();
    after.steps = [after.steps[0], after.steps[2], after.steps[1]];
    const changes = diff(abc(), after);
    expect(changes.steps_changed).toHaveLength(1);
    expect(changes.steps_changed[0]).toMatchObject({ parent_id: null, change: 'moved' });
    expect(['b', 'c']).toContain(changes.steps_changed[0].step_id);
    expect(changes.checks_changed).toEqual([]);
  });

  test('(a) one step carried from the end to the front is the one moved', () => {
    const before = scenario([step('a'), step('b'), step('c'), step('d')]);
    const after = clone(before);
    after.steps = [after.steps[3], after.steps[0], after.steps[1], after.steps[2]];
    expect(diff(before, after).steps_changed).toEqual([{ step_id: 'd', parent_id: null, change: 'moved' }]);
  });

  test('(b) a step inserted before b moves nothing', () => {
    const after = abc();
    after.steps.splice(1, 0, step('x'));
    expect(moves(diff(abc(), after))).toEqual([]);
  });

  test('(c) a removed step moves nothing', () => {
    const after = abc();
    after.steps.splice(0, 1);
    expect(moves(diff(abc(), after))).toEqual([]);
  });

  test('(d) a step that moved and was edited has both entries', () => {
    const after = abc();
    after.steps = [after.steps[2], after.steps[0], after.steps[1]];
    after.steps[0].target = 'C2';
    expect(diff(abc(), after).steps_changed).toEqual([
      { step_id: 'c', parent_id: null, change: 'moved' },
      { step_id: 'c', parent_id: null, change: 'edited', fields: ['target'] },
    ]);
  });

  test('(e) a sub-step moved within its parent', () => {
    const doc = () => scenario([step('flow', { sub_steps: [step('a'), step('b'), step('c')] })]);
    const after = doc();
    const subs = after.steps[0].sub_steps;
    after.steps[0].sub_steps = [subs[2], subs[0], subs[1]];
    const changes = diff(doc(), after);
    expect(changes.steps_changed).toEqual([{ step_id: 'c', parent_id: 'flow', change: 'moved' }]);
    expect(changes.checks_changed).toEqual([]);
  });
});

describe('decision 1: a duplicate id is reported, naming the file and the id', () => {
  test.each([
    ['a step id, top level', 'before', (d) => { d.steps.push(step('tap_save')); }, 'step', 'tap_save'],
    ['a step id, nested', 'after', (d) => { d.steps[0].sub_steps = [step('tap_pay')]; }, 'step', 'tap_pay'],
    ['an assertion id', 'after', (d) => { d.assertions.push(assertion('assert_total', 'open_cart')); }, 'assertion', 'assert_total'],
    ['an assertion id', 'before', (d) => { d.assertions.push(assertion('assert_saved', 'open_cart')); }, 'assertion', 'assert_saved'],
  ])('%s in %s', (_label, side, edit, kind, id) => {
    const before = BASE();
    const after = BASE();
    edit(side === 'before' ? before : after);
    expect(compareDocs(before, after)).toEqual({ duplicate: { side, kind, id } });
  });
});

describe('decision 2: a step moved to another parent', () => {
  test('is one moved entry naming both parents', () => {
    const doc = () => scenario([step('p1', { sub_steps: [step('x'), step('y')] }), step('p2', { sub_steps: [step('z')] })]);
    const after = doc();
    const x = after.steps[0].sub_steps.shift();
    after.steps[1].sub_steps.push(x);
    expect(diff(doc(), after)).toEqual({
      ...EMPTY, steps_changed: [{ step_id: 'x', parent_id: 'p2', change: 'moved', from_parent_id: 'p1' }],
    });
  });

  test('to the top level, and edited too', () => {
    const doc = () => scenario([step('p1', { sub_steps: [step('x')] }), step('b')]);
    const after = doc();
    const x = after.steps[0].sub_steps.pop();
    delete after.steps[0].sub_steps;
    after.steps.push({ ...x, target: 'X2' });
    const changes = diff(doc(), after);
    expect(changes.steps_changed).toEqual([
      { step_id: 'x', parent_id: null, change: 'moved', from_parent_id: 'p1' },
      { step_id: 'x', parent_id: null, change: 'edited', fields: ['target'] },
    ]);
  });
});

describe('decision 3: a step moved under a parent that can skip it', () => {
  const doc = (p2extra) => scenario([
    step('p1', { sub_steps: [step('x')] }),
    step('p2', { ...p2extra, sub_steps: [step('z')] }),
  ]);
  const moveX = (before) => {
    const after = clone(before);
    after.steps[1].sub_steps.push(after.steps[0].sub_steps.pop());
    return diff(before, after);
  };
  const parentSkip = (fields, ancestorId) => ({ ...skipEntry('x', fields, 'p2'), ancestor_id: ancestorId });

  test.each([
    ['optional', { optional: true }, ['optional']],
    ['on_failure: skip', { on_failure: 'skip' }, ['on_failure']],
    ['a condition', { condition: { type: 'element_visible', element_description: 'Z' } }, ['condition']],
  ])('a parent that is %s', (_label, extra, fields) => {
    expect(moveX(doc(extra)).checks_changed).toEqual([parentSkip(fields, 'p2')]);
  });

  test('a grandparent up the new chain counts', () => {
    const before = scenario([
      step('p1', { sub_steps: [step('x')] }),
      step('g', { optional: true, sub_steps: [step('p2', { sub_steps: [step('z')] })] }),
    ]);
    const after = clone(before);
    after.steps[1].sub_steps[0].sub_steps.push(after.steps[0].sub_steps.pop());
    expect(diff(before, after).checks_changed).toEqual([parentSkip(['optional'], 'g')]);
  });

  test('a move between two parents that are both optional gives no entry', () => {
    const before = scenario([
      step('p1', { optional: true, sub_steps: [step('x')] }),
      step('p2', { optional: true, sub_steps: [step('z')] }),
    ]);
    const changes = moveX(before);
    expect(changes.checks_changed).toEqual([]);
    expect(changes.steps_changed).toEqual([{ step_id: 'x', parent_id: 'p2', change: 'moved', from_parent_id: 'p1' }]);
  });

  test('a move from one conditioned parent to one with a different condition is easier to skip', () => {
    const before = scenario([
      step('p1', { condition: { type: 'element_visible', element_description: 'Cart' }, sub_steps: [step('x')] }),
      step('p2', { condition: { type: 'element_visible', element_description: 'Never shown' }, sub_steps: [step('z')] }),
    ]);
    expect(moveX(before).checks_changed).toEqual([parentSkip(['condition'], 'p2')]);
  });

  test('a move between two parents with the same condition gives no entry', () => {
    const condition = { type: 'element_visible', element_description: 'Cart' };
    const before = scenario([
      step('p1', { condition, sub_steps: [step('x')] }),
      step('p2', { condition: { element_description: 'Cart', type: 'element_visible' }, sub_steps: [step('z')] }),
    ]);
    expect(moveX(before).checks_changed).toEqual([]);
  });

  test('a move under a plain parent gives no entry', () => {
    expect(moveX(doc({})).checks_changed).toEqual([]);
  });

  test('the step made optional itself and moved under a conditioned parent: two entries', () => {
    const before = doc({ condition: { type: 'element_visible', element_description: 'Z' } });
    const after = clone(before);
    const x = after.steps[0].sub_steps.pop();
    after.steps[1].sub_steps.push({ ...x, optional: true });
    expect(diff(before, after).checks_changed).toEqual([
      skipEntry('x', ['optional'], 'p2'),
      parentSkip(['condition'], 'p2'),
    ]);
  });
});
