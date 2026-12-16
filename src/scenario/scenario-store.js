'use strict';

// Where a scenario named by id lives (#586): the workspace's `scenarios/`
// directory, one `<scenario_id>.json` per id, so `glight run <scenario_id>`
// can find it. The pure half of reading one by id: the id check and the path.
// The read is loadScenario's, driven by resolveScenarioArg in
// src/run/prepare.js.
//
// The id check, idRefusal, is the one for every id the workspace stores a
// file under: the scenario schema's scenario_id pattern, in one path segment
// (pathSegmentRefusal), so an id can never name a file outside its directory.
// The subscenario store (a subscenario id has the same form) reuses it.

const path = require('path');

const { workspaceDir } = require('../workspace/layout');
const { pathSegmentRefusal } = require('../util/path-segment');
const scenarioSchema = require('../schemas/scenario_schema.json');

const SCENARIOS_DIRNAME = 'scenarios';

// The scenario schema's scenario_id form.
const ID_PATTERN = new RegExp(scenarioSchema.properties.scenario_id.pattern);

function scenariosDir(projectRoot) {
  return path.join(workspaceDir(projectRoot), SCENARIOS_DIRNAME);
}

function scenarioPath(projectRoot, id) {
  return path.join(scenariosDir(projectRoot), `${id}.json`);
}

// Why `id` cannot name a scenario (or a subscenario), or null when it can.
function idRefusal(id) {
  if (typeof id !== 'string') return 'not a string';
  const segment = pathSegmentRefusal(id);
  if (segment) return segment;
  if (!ID_PATTERN.test(id)) return `does not match ${ID_PATTERN.source}`;
  return null;
}

module.exports = { scenariosDir, scenarioPath, idRefusal, SCENARIOS_DIRNAME };
