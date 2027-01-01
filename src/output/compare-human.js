'use strict';

// `glight scenario compare --human` (#620): one line per entry, in three
// sections, so the added checks read apart from the changed ones; `no
// changes` when all three lists are empty. src/cli.js attaches it only to
// handleScenarioCompare's success envelope; a failure takes the generic
// render. JSON output never comes through here.

const { neutraliseControls } = require('./neutralise');

const fieldsPart = (e) => (e.fields ? ` (${e.fields.join(', ')})` : '');
const underPart = (e) => (e.parent_id ? ` under ${e.parent_id}` : '');

function stepLine(e) {
  const from = e.from_parent_id !== undefined ? ` from ${e.from_parent_id === null ? 'the top level' : e.from_parent_id}` : '';
  return `  ${e.change} step ${e.step_id}${underPart(e)}${from}${fieldsPart(e)}`;
}

function checkLine(e) {
  if (e.assertion_id !== null) return `  ${e.change} assertion ${e.assertion_id}${fieldsPart(e)}`;
  const via = e.ancestor_id ? ` by its ancestor ${e.ancestor_id}` : '';
  return `  ${e.change} step ${e.step_id}${underPart(e)}${via}${fieldsPart(e)}`;
}

function renderCompareHuman(envelope) {
  const { steps_changed: steps, checks_changed: checks, checks_added: added } = envelope.data;
  if (steps.length === 0 && checks.length === 0 && added.length === 0) return 'no changes';
  const lines = [`ok: ${envelope.hint}`];
  if (steps.length > 0) lines.push('Steps changed:', ...steps.map(stepLine));
  if (checks.length > 0) lines.push('Checks changed:', ...checks.map(checkLine));
  if (added.length > 0) lines.push('Checks added:', ...added.map((e) => `  assertion ${e.assertion_id}`));
  // Ids come from the files; never let one drive the terminal (#349).
  return neutraliseControls(lines.join('\n'));
}

module.exports = { renderCompareHuman };
