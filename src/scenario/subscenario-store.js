'use strict';

// Where subscenarios live (#445): the workspace's `subscenarios/` directory,
// one `<subscenario_id>.json` per id. The pure half of reading one by id: the
// id check and the path. The read itself, readSubscenario, lives in load.js
// beside the loader it calls (this module would otherwise require load.js
// while load.js requires it: a cycle).
//
// An id is refused before any filesystem access by the scenario store's
// idRefusal (a subscenario id has the scenario id's form: one path segment,
// snake_case), so it can never name a file outside the directory; this module
// re-exports it for its callers. The directory is optional: a workspace
// without it simply has no subscenarios.

const path = require('path');

const { workspaceDir } = require('../workspace/layout');
const { idRefusal } = require('./scenario-store');

const SUBSCENARIOS_DIRNAME = 'subscenarios';

function subscenariosDir(projectRoot) {
  return path.join(workspaceDir(projectRoot), SUBSCENARIOS_DIRNAME);
}

function subscenarioPath(projectRoot, id) {
  return path.join(subscenariosDir(projectRoot), `${id}.json`);
}

module.exports = { subscenariosDir, subscenarioPath, idRefusal, SUBSCENARIOS_DIRNAME };
