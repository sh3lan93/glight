'use strict';

// Where a scenario named by id lives (#586): the workspace's `scenarios/`
// directory, one `<scenario_id>.json` per id, so `glight run <scenario_id>`
// can find it. The pure half of reading one by id: the path. The read
// itself, readScenarioById, lives in load.js beside the loader it calls (as
// readSubscenario does, for the same reason: no require cycle).
//
// The id check is subscenario-store's idRefusal: a scenario id and a
// subscenario id have one form (the scenario schema's scenario_id pattern),
// and one path segment, so neither can name a file outside its directory.

const path = require('path');

const { workspaceDir } = require('../workspace/layout');

const SCENARIOS_DIRNAME = 'scenarios';

function scenariosDir(projectRoot) {
  return path.join(workspaceDir(projectRoot), SCENARIOS_DIRNAME);
}

function scenarioPath(projectRoot, id) {
  return path.join(scenariosDir(projectRoot), `${id}.json`);
}

module.exports = { scenariosDir, scenarioPath, SCENARIOS_DIRNAME };
