'use strict';

// `glight scenario list` (#539): a compact view of what the workspace's saved
// scenarios already cover, read-only, so an agent about to record one can see
// whether a scenario already covers the flow, without reading every step.
//
// The directory is read by workspaceJsonFiles, through safeDir as every
// workspace read is: a linked `scenarios/` (or a linked component above it)
// is refused environment, the message naming the path and never what it
// points at. A missing directory is an empty list. Each top-level `*.json`
// file is loaded by path through loadScenario, the one scenario reader (the
// one `glight run` uses), without --strict: advisory replay findings do not
// make an entry invalid. A file it refuses (bad JSON, a schema failure, a
// call to a missing subscenario, a linked leaf) is listed as invalid with the
// refusal's message and hint; one bad file never fails the list.
//
// An entry summarises, never restates, the scenario: the targets its OWN
// steps touch and the subscenarios it calls (the loader's expanded tree is
// walked by flattenSteps; a step inside a call has a scoped id, so
// `scopeOf(id) !== ''` leaves the subscenario's steps out), and the count of
// its own assertions (a called subscenario's are appended with scoped ids).

const { workspaceJsonFiles } = require('../workspace/json-files');
const { loadScenario } = require('./load');
const { scenariosDir, scenarioPath } = require('./scenario-store');
const { flattenSteps } = require('./steps');
const { scopeOf } = require('./references');

const JSON_EXT = '.json';
const CALL_ACTION = 'run_scenario';

const isOwn = (id) => scopeOf(id) === '';
const nonEmptyString = (v) => typeof v === 'string' && v !== '';

// The unique values `pick` returns over the scenario's own steps, in
// depth-first document order.
function ownValues(scenario, pick) {
  const seen = new Set();
  for (const { step } of flattenSteps(scenario)) {
    if (!isOwn(step.id)) continue;
    const value = pick(step);
    if (nonEmptyString(value)) seen.add(value);
  }
  return [...seen];
}

function entryFor(validators, projectRoot, name) {
  const id = name.slice(0, -JSON_EXT.length);
  const file = scenarioPath(projectRoot, id);
  const loaded = loadScenario(validators, file, { projectRoot });
  if (loaded.failure) {
    const { error, hint } = loaded.failure.envelope;
    return { id, file, valid: false, error: { message: error.message, hint } };
  }
  const s = loaded.scenario;
  return {
    id: s.scenario_id,
    file,
    valid: true,
    name: s.name,
    ...(typeof s.description === 'string' ? { description: s.description } : {}),
    tags: Array.isArray(s.tags) ? s.tags : [],
    targets: ownValues(s, (step) => step.target),
    subscenarios: ownValues(s, (step) => (step.action === CALL_ACTION ? step.subscenario : undefined)),
    assertions: (Array.isArray(s.assertions) ? s.assertions : []).filter((a) => a && isOwn(a.id)).length,
  };
}

// The texts `match` is looked for in: every summary field for a valid entry,
// the id and file for an invalid one.
function searchable(entry) {
  if (!entry.valid) return [entry.id, entry.file];
  return [entry.id, entry.name, entry.description, ...entry.tags, ...entry.targets, ...entry.subscenarios];
}

function matches(entry, needle) {
  return searchable(entry).some((text) => typeof text === 'string' && text.toLowerCase().includes(needle));
}

// Returns `{ scenarios: [entry], total }`, sorted by file name, `total` the
// count before `match` narrowed it; or `{ failure: { envelope, exitKind } }`
// when the directory itself is refused. An entry is `{ id, file, valid: true,
// name, description?, tags, targets, subscenarios, assertions }` or
// `{ id, file, valid: false, error: { message, hint } }`. `match`, a
// non-empty string, keeps the entries one of whose texts contains it, case
// insensitively.
function listScenarios(validators, projectRoot, { match } = {}) {
  const listed = workspaceJsonFiles(projectRoot, scenariosDir(projectRoot));
  if (listed.failure) return listed;
  const all = listed.names.map((name) => entryFor(validators, projectRoot, name));
  if (!nonEmptyString(match)) return { scenarios: all, total: all.length };
  const needle = match.toLowerCase();
  return { scenarios: all.filter((entry) => matches(entry, needle)), total: all.length };
}

module.exports = { listScenarios };
