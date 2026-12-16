'use strict';

// Where scenarios live (#587): the workspace's `scenarios/` directory, one
// `<scenario_id>.json` per scenario. The one place the directory is named:
// the scaffold creates it and `glight suite` with no path runs what it holds.
//
// No id check here: a scenario is read by path, not by id. The id check for
// the by-id read of a subscenario lives in subscenario-store.js.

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
