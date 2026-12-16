'use strict';

// Where a scenario named by id lives (#586): the workspace's `scenarios/`
// directory, one `<scenario_id>.json` per id. The id check itself is the
// subscenario store's idRefusal, reused, not restated.

const path = require('path');

const { scenariosDir, scenarioPath, SCENARIOS_DIRNAME } = require('../../../src/scenario/scenario-store');
const { workspaceDir } = require('../../../src/workspace/layout');

const root = path.join(path.sep, 'tmp', 'project');

describe('scenario store', () => {
  test('scenariosDir is scenarios/ in the workspace', () => {
    expect(SCENARIOS_DIRNAME).toBe('scenarios');
    expect(scenariosDir(root)).toBe(path.join(workspaceDir(root), 'scenarios'));
  });

  test('scenarioPath is scenarios/<id>.json in the workspace', () => {
    expect(scenarioPath(root, 'checkout_flow')).toBe(path.join(workspaceDir(root), 'scenarios', 'checkout_flow.json'));
  });
});
