'use strict';

// The one line the reports show for a result's `failure_evidence` (#618):
// the HTML report under the run's name (src/result/html.js), the JUnit export
// in the failing testcase's <system-out> (src/result/junit.js). One wording,
// here:
//
//   failure evidence: screen 1080x2400; app in front com.example.app
//   (expected com.example.app); crash none; tap_checkout: not_listed
//
// then one part per failure: `<step id>` or, for an assertion, the words an
// adjustment uses (`assertion <id> (step <id>)`), its target state (`target
// not checked` when there is none: the step has no target, or the list or the
// screen size could not be read), `, timed out` after an engine timeout, and
// the adjustment's ` (recorded by the agent)` when the agent recorded it.
//
// The element list is never read here: the screen's text stays in the result
// file. A report reads a finalized file as written, not one the schema
// checked (src/result/report-context.js), so a value that is not a string,
// number or boolean reads "(unreadable)" (adjustment-kinds' `shown`), and
// evidence that is not an object renders no line at all. The caller escapes.

const { isPlainObject } = require('../util/is-plain-object');
const { shown, assertionOn, AGENT_SUFFIX } = require('./adjustment-kinds');

const orUnknown = (value) => (value === null || value === undefined ? 'unknown' : shown(value));

function screenText(screen) {
  if (screen === null || screen === undefined) return 'unknown';
  if (!isPlainObject(screen)) return '(unreadable)';
  return `${shown(screen.width)}x${shown(screen.height)}`;
}

function failureText(entry) {
  const on = entry.assertion_id != null ? assertionOn(entry) : shown(entry.step_id);
  const state = entry.target_state === null || entry.target_state === undefined ? 'target not checked' : shown(entry.target_state);
  return `${on}: ${state}${entry.timed_out === true ? ', timed out' : ''}${entry.by === 'agent' ? AGENT_SUFFIX : ''}`;
}

// The line, or '' when the result has no evidence a report can read.
function evidenceLine(evidence) {
  if (!isPlainObject(evidence)) return '';
  const failures = Array.isArray(evidence.failures) ? evidence.failures.filter(isPlainObject) : [];
  return [
    `failure evidence: screen ${screenText(evidence.screen)}`,
    `app in front ${orUnknown(evidence.app_in_front)} (expected ${orUnknown(evidence.app_expected)})`,
    `crash ${orUnknown(evidence.crash)}`,
    ...failures.map(failureText),
  ].join('; ');
}

module.exports = { evidenceLine };
