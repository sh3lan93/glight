'use strict';

// The diff behind `glight scenario compare` (#620): what changed between two
// AUTHORED documents of the same kind (scenario or subscenario), as three
// lists. Pure: no file, no device, no expansion (a call step is compared as
// written, never the subscenario it calls).
//
// Only `steps` and `assertions` are compared; every root field (scenario_id,
// subscenario_id, name, description, platform, metadata, variables, inputs,
// outputs, …) is in no list. Steps are matched by `id` across the whole tree
// (flattenSteps), assertions by `id`. Field equality is util's deep strict
// equality, which ignores key order; a step's `id` and `sub_steps` are never
// one of its fields, so a changed child does not mark its parent.
//
//   steps_changed   { step_id, parent_id, change, fields?, from_parent_id? }
//                   change: added | removed | edited | moved. `parent_id` is
//                   the step whose sub_steps hold it (after's; before's for a
//                   removed one), null at the top level. `fields` (sorted) on
//                   edited only; `from_parent_id` on a move to another parent.
//                   A step that moved and was edited has both entries.
//   checks_changed  { step_id, parent_id, assertion_id, change, fields?,
//                   ancestor_id? }
//                   An assertion removed or edited (`step_id`/`parent_id`
//                   null; `fields` on edited), or a step made easier to skip
//                   (`assertion_id` null, change easier_to_skip, `fields` of
//                   optional / on_failure / condition). A step moved under an
//                   ancestor that skips it where its old chain did not gets
//                   its own easier_to_skip entry naming that `ancestor_id` and
//                   the ancestor's fields.
//   checks_added    { assertion_id }, an assertion new in after.
//
// Order: the entries of steps and assertions present in after come in after's
// document order, then the removed ones in before's.

const { isDeepStrictEqual } = require('util');
const { flattenSteps } = require('./steps');

// What is never a step's or an assertion's field in `fields`.
const NOT_STEP_FIELDS = new Set(['id', 'sub_steps']);
const NOT_ASSERTION_FIELDS = new Set(['id']);

// The fields, sorted, whose values differ between two objects (`skip` never).
function changedFields(a, b, skip) {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].filter((k) => !skip.has(k) && !isDeepStrictEqual(a[k], b[k])).sort();
}

const hasCondition = (step) => step.condition !== undefined && step.condition !== null;

// The skip fields a step carries: what lets a run pass it by.
function skipFieldsOf(step) {
  const fields = [];
  if (hasCondition(step)) fields.push('condition');
  if (step.on_failure === 'skip') fields.push('on_failure');
  if (step.optional === true) fields.push('optional');
  return fields;
}

// The fields, sorted, that make `after` easier to skip than `before`: optional
// or on_failure newly set to skip, a condition added or changed (the verb
// cannot tell whether the new one skips more often). Removing one, or writing
// its default, is not.
function easierToSkip(before, after) {
  const fields = [];
  if (hasCondition(after) && (!hasCondition(before) || !isDeepStrictEqual(before.condition, after.condition))) {
    fields.push('condition');
  }
  if (before.on_failure !== 'skip' && after.on_failure === 'skip') fields.push('on_failure');
  if (before.optional !== true && after.optional === true) fields.push('optional');
  return fields;
}

// The indices of one longest strictly increasing subsequence of `values`
// (patience sorting): the items that keep their relative order.
function longestIncreasing(values) {
  const tails = [];
  const prev = new Array(values.length).fill(-1);
  values.forEach((v, i) => {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (values[tails[mid]] < v) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) prev[i] = tails[lo - 1];
    tails[lo] = i;
  });
  const keep = new Set();
  for (let k = tails.length ? tails[tails.length - 1] : -1; k !== -1; k = prev[k]) keep.add(k);
  return keep;
}

// One document's steps and assertions by id, or the first id it uses twice.
function indexDoc(doc) {
  const entries = flattenSteps(doc);
  const entryOf = new Map(entries.map((e) => [e.step, e]));
  const steps = new Map();
  const children = new Map();
  for (const { step, parent } of entries) {
    if (typeof step.id !== 'string') continue;
    if (steps.has(step.id)) return { duplicate: { kind: 'step', id: step.id } };
    const parentId = parent ? parent.id : null;
    const chain = [];
    for (let p = parent; p; p = entryOf.get(p).parent) chain.push(p);
    if (!children.has(parentId)) children.set(parentId, []);
    const siblings = children.get(parentId);
    steps.set(step.id, { step, parentId, chain, position: siblings.length });
    siblings.push(step.id);
  }
  const assertions = new Map();
  for (const a of Array.isArray(doc.assertions) ? doc.assertions : []) {
    if (!a || typeof a.id !== 'string') continue;
    if (assertions.has(a.id)) return { duplicate: { kind: 'assertion', id: a.id } };
    assertions.set(a.id, a);
  }
  return { steps, children, assertions };
}

// The steps that moved among their siblings: per parent, the children it
// holds in both files, the ones outside a longest run that kept before's
// order (the smallest set that explains the new order). A step inserted or
// removed beside them moves nothing.
function movedWithinParent(before, after) {
  const moved = new Set();
  for (const [parentId, ids] of after.children) {
    const stayed = ids.filter((id) => before.steps.has(id) && before.steps.get(id).parentId === parentId);
    const positions = stayed.map((id) => before.steps.get(id).position);
    const keep = longestIncreasing(positions);
    stayed.forEach((id, i) => {
      if (!keep.has(i)) moved.add(id);
    });
  }
  return moved;
}

// The easier_to_skip entries a step moved to another parent gets from its new
// ancestors: per ancestor, nearest first, the skip fields it carries that the
// old chain did not cover and no nearer new ancestor already named.
// `optional` and `on_failure` skip with one value, so any old ancestor with
// the field covers it; a `condition` is covered only by an old ancestor with
// a deep-equal condition, since a different one may skip more often (as for
// a step's own changed condition).
function ancestorSkips(id, was, now) {
  const named = new Set(was.chain.flatMap(skipFieldsOf).filter((f) => f !== 'condition'));
  const oldConditions = was.chain.filter(hasCondition).map((p) => p.condition);
  const covered = (ancestor, f) => named.has(f)
    || (f === 'condition' && oldConditions.some((c) => isDeepStrictEqual(c, ancestor.condition)));
  const out = [];
  for (const ancestor of now.chain) {
    const fields = skipFieldsOf(ancestor).filter((f) => !covered(ancestor, f));
    fields.filter((f) => f !== 'condition').forEach((f) => named.add(f));
    if (fields.length > 0) {
      out.push({
        step_id: id, parent_id: now.parentId, assertion_id: null, change: 'easier_to_skip', fields, ancestor_id: ancestor.id,
      });
    }
  }
  return out;
}

// Compare two authored documents. Returns `{ changes: { steps_changed,
// checks_changed, checks_added } }`, or `{ duplicate: { side, kind, id } }`
// when `side` ('before' | 'after') uses a step or assertion id twice
// (`kind` 'step' | 'assertion'): matching by id cannot pair such a file.
function compareDocs(beforeDoc, afterDoc) {
  const before = indexDoc(beforeDoc);
  if (before.duplicate) return { duplicate: { side: 'before', ...before.duplicate } };
  const after = indexDoc(afterDoc);
  if (after.duplicate) return { duplicate: { side: 'after', ...after.duplicate } };

  const stepsChanged = [];
  const checksChanged = [];
  const moved = movedWithinParent(before, after);

  for (const [id, now] of after.steps) {
    const was = before.steps.get(id);
    if (!was) {
      stepsChanged.push({ step_id: id, parent_id: now.parentId, change: 'added' });
      continue;
    }
    if (was.parentId !== now.parentId) {
      stepsChanged.push({ step_id: id, parent_id: now.parentId, change: 'moved', from_parent_id: was.parentId });
    } else if (moved.has(id)) {
      stepsChanged.push({ step_id: id, parent_id: now.parentId, change: 'moved' });
    }
    const fields = changedFields(was.step, now.step, NOT_STEP_FIELDS);
    if (fields.length > 0) stepsChanged.push({ step_id: id, parent_id: now.parentId, change: 'edited', fields });
    const skip = easierToSkip(was.step, now.step);
    if (skip.length > 0) {
      checksChanged.push({ step_id: id, parent_id: now.parentId, assertion_id: null, change: 'easier_to_skip', fields: skip });
    }
    if (was.parentId !== now.parentId) checksChanged.push(...ancestorSkips(id, was, now));
  }
  for (const [id, was] of before.steps) {
    if (!after.steps.has(id)) stepsChanged.push({ step_id: id, parent_id: was.parentId, change: 'removed' });
  }

  const checksAdded = [];
  for (const [id, a] of after.assertions) {
    const b = before.assertions.get(id);
    if (!b) {
      checksAdded.push({ assertion_id: id });
      continue;
    }
    const fields = changedFields(b, a, NOT_ASSERTION_FIELDS);
    if (fields.length > 0) {
      checksChanged.push({ step_id: null, parent_id: null, assertion_id: id, change: 'edited', fields });
    }
  }
  for (const id of before.assertions.keys()) {
    if (!after.assertions.has(id)) {
      checksChanged.push({ step_id: null, parent_id: null, assertion_id: id, change: 'removed' });
    }
  }

  return { changes: { steps_changed: stepsChanged, checks_changed: checksChanged, checks_added: checksAdded } };
}

module.exports = { compareDocs };
