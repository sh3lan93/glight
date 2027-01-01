'use strict';

// The closed list of adjustment kinds (#617): what a run needed to pass that
// the scenario did not say. One frozen row per kind, in the order
// `data.adjustments` lays out its counts. Every reader of a kind goes through
// this table: the store refuses a kind not in it, `--adjustment`
// (src/result/flags.js parseAdjustment) accepts exactly the rows whose
// `agent` column names the verb, the schema's `kind` enum is tested equal to
// it, and the outputs count and print through the helpers below.
//
// Columns:
//   kind     the value written to a result's `adjustments[].kind`
//   agent    how the kind reaches a result an agent writes through the
//            `glight result` verbs:
//              derived    the store derives it from the step record
//                         (stepAdjustments); never typed
//              step       the agent types it: `result add-step --adjustment`
//              assertion  `glight assert` decides it and the agent copies it:
//                         `result add-assertion --adjustment`
//              none       it cannot happen when the agent drives
//   by       who an entry of this kind recorded on the agent path is
//            credited to (`glight` when glight decided it, `agent` when only
//            the agent saw it); null for `none`. On `glight run` every entry
//            is `glight`.
//   refusal  for `derived` and `none`: why `--adjustment` refuses the kind,
//            and where it comes from instead.
//
// Adding a kind is one row here, as #619 added `reached` (agent 'none' with
// its refusal); the schema enum test and the outputs follow.

const { ownValue } = require('../util/own-key');

const row = (kind, agent, by, refusal = null) => Object.freeze({ kind, agent, by, refusal });

const ADJUSTMENT_KINDS = Object.freeze([
  row('retried', 'derived', 'glight',
    'retried is recorded from the step\'s attempts: record the step with --attempts <n>, and glight adds it when the step passed'),
  row('failure_skipped', 'derived', 'glight',
    'failure_skipped is recorded from a skipped step that carries its error: record the step with --status skipped --error-message <error>'),
  row('first_of_many', 'step', 'agent'),
  // #619: glight run waited for or scrolled to a target that was not on
  // screen (run.auto_reach). The agent's one-shot verbs never scroll.
  row('reached', 'none', null,
    'reached cannot happen when the agent drives: only glight run scrolls to a target, with run.auto_reach on'),
  row('app_refocused', 'none', null,
    'app_refocused cannot happen when the agent drives: glight launch never checks which app is in front and never launches twice'),
  row('loading_unchecked', 'none', null,
    'loading_unchecked cannot happen when the agent drives: there is no configured loading check when the agent judges the screen itself'),
  // #637: a screen read failed because adb broke under it and was read again.
  // A one-shot verb only logs it (device.read_retried).
  row('read_retried', 'none', null,
    'read_retried cannot happen when the agent drives: a one-shot verb records a retried screen read only in the log'),
  row('screen_unsettled', 'assertion', 'glight'),
  row('baseline_recorded', 'assertion', 'glight'),
]);

// Who recorded an entry; the schema's `by` enum.
const ADJUSTMENT_BY = Object.freeze(['glight', 'agent']);

// The `result` verbs that take `--adjustment`: the `agent` column each
// accepts and, when it is limited to one assertion type, that type.
const ADJUSTMENT_VERBS = Object.freeze({
  'add-step': Object.freeze({ agent: 'step', type: null }),
  'add-assertion': Object.freeze({ agent: 'assertion', type: 'screenshot_match' }),
});

function kindRow(kind) {
  return ADJUSTMENT_KINDS.find((r) => r.kind === kind) || null;
}

function verbRow(verb) {
  const found = ownValue(ADJUSTMENT_VERBS, verb);
  if (!found) throw new Error(`unknown verb "${verb}" for --adjustment`);
  return found;
}

// The kinds `result <verb> --adjustment` accepts, in table order.
function acceptedKinds(verb) {
  const { agent } = verbRow(verb);
  return ADJUSTMENT_KINDS.filter((r) => r.agent === agent).map((r) => r.kind);
}

// The verb whose `--adjustment` takes a kind, or null when none does.
function verbFor(kind) {
  const r = kindRow(kind);
  return r ? Object.keys(ADJUSTMENT_VERBS).find((verb) => ADJUSTMENT_VERBS[verb].agent === r.agent) || null : null;
}

const asList = (list) => (Array.isArray(list) ? list.filter((e) => e !== null && typeof e === 'object') : []);

// `{ total, <kind>: n, ... }`: every kind, zeros included, in table order. A
// result written before #617 has no list and reads as none. An entry of a
// kind this build does not know counts in the total only.
function adjustmentCounts(list) {
  const entries = asList(list);
  const counts = { total: entries.length };
  for (const { kind } of ADJUSTMENT_KINDS) counts[kind] = entries.filter((e) => e.kind === kind).length;
  return counts;
}

// A count in words, for the summaries (`glight run --human`'s status line,
// `glight suite --human`'s rows, the HTML badge): "1 adjustment",
// "2 adjustments"; empty for none.
function adjustmentsLabel(total) {
  const n = Number(total) > 0 ? Number(total) : 0;
  return n ? `${n} adjustment${n === 1 ? '' : 's'}` : '';
}

// The hint sentence naming a run's adjustments, shared by `glight run` and
// `result finalize`; empty when there are none. Counts only, so it never
// repeats a message.
function adjustmentsSentence(list) {
  const counts = adjustmentCounts(list);
  if (counts.total === 0) return '';
  const byKind = ADJUSTMENT_KINDS.filter((r) => counts[r.kind] > 0).map((r) => `${counts[r.kind]} ${r.kind}`);
  const one = counts.total === 1;
  return `${counts.total} adjustment${one ? ' was' : 's were'} recorded (${byKind.join(', ')}); ` +
    "the result's adjustments list each one.";
}

// The key an adjustment is recorded once per (#617, S16): `by` is not in it.
// The store dedups on it; a verb echoing what one call recorded does too.
const adjustmentKey = (e) => JSON.stringify([e.step_id, e.assertion_id, e.kind, e.message]);

// The entries of a list, each key once, first kept.
function uniqueAdjustments(list) {
  const seen = new Set();
  return list.filter((e) => {
    const key = adjustmentKey(e);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// The parts of one entry every output shows: its kind, what it is on, its
// message, and whether the agent recorded it. The HTML report escapes them;
// adjustmentLine joins them for `--human` and JUnit.
// A report reads a finalized file as written, not one the schema checked
// (src/result/report-context.js), so a value that is not a string, number or
// boolean reads "(unreadable)" instead of being stringified.
const shown = (value) => (['string', 'number', 'boolean'].includes(typeof value) ? String(value) : '(unreadable)');

// What an entry keyed by step_id and assertion_id is on, for an assertion:
// "assertion <id> (step <id>)". The failure evidence line (#618,
// src/result/failure-evidence.js) names an assertion the same way.
const assertionOn = (entry) => `assertion ${shown(entry.assertion_id)} (step ${shown(entry.step_id)})`;

// The words that end the one-line form of an entry the agent recorded; the
// failure evidence line (#618) ends with the same ones.
const AGENT_SUFFIX = ' (recorded by the agent)';

function adjustmentParts(entry) {
  const on = entry.assertion_id != null ? assertionOn(entry) : `step ${shown(entry.step_id)}`;
  return { kind: shown(entry.kind), on, message: shown(entry.message), agent: entry.by === 'agent' };
}

function adjustmentLine(entry) {
  const { kind, on, message, agent } = adjustmentParts(entry);
  return `${kind} on ${on}: ${message}${agent ? AGENT_SUFFIX : ''}`;
}

// The one rule deriving `retried` and `failure_skipped` from a step record
// (the shape ResultStore#addStep takes, with its status already a schema
// value): retried when it passed after more than one attempt; failure_skipped
// when it was skipped with an error, which a condition skip (no error) and a
// step left to the agent (needs_agent) are not. Both `glight run` and an
// agent's `result add-step` reach it, so a kind has one source. Returns the
// entries without `by`: the store credits them to glight.
function stepAdjustments({ step_id, status, attempts = 1, error_message = null, needs_agent = false } = {}) {
  const entries = [];
  const n = Number(attempts);
  if (status === 'passed' && n > 1) {
    // The same condition the store's flakiness observation uses, so a value
    // `--attempts` always accepted (2.5) still yields both; `attempts` is
    // written only when it is the whole number the schema allows.
    entries.push({
      step_id, assertion_id: null, kind: 'retried', message: `passed on attempt ${n}`,
      ...(Number.isInteger(n) ? { attempts: n } : {}),
    });
  }
  const error = typeof error_message === 'string' ? error_message.trim() : '';
  if (status === 'skipped' && needs_agent !== true && error) {
    entries.push({ step_id, assertion_id: null, kind: 'failure_skipped', message: `failed and was skipped: ${error}` });
  }
  return entries;
}

module.exports = {
  ADJUSTMENT_KINDS,
  verbRow,
  ADJUSTMENT_BY,
  ADJUSTMENT_VERBS,
  kindRow,
  acceptedKinds,
  verbFor,
  adjustmentCounts,
  adjustmentsSentence,
  adjustmentsLabel,
  shown,
  assertionOn,
  AGENT_SUFFIX,
  adjustmentParts,
  adjustmentLine,
  stepAdjustments,
  adjustmentKey,
  uniqueAdjustments,
};
