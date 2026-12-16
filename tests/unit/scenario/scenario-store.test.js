'use strict';

// scenario-store (#587): where top-level scenarios live, built from the
// workspace root, so `glight suite` with no path and the scaffold name the
// same directory.

const path = require('path');

const { workspaceDir } = require('../../../src/workspace/layout');
const { scenariosDir, scenarioPath, SCENARIOS_DIRNAME } = require('../../../src/scenario/scenario-store');

const root = path.join(path.sep, 'tmp', 'project');

test('the scenarios directory is scenarios/ under the workspace', () => {
  expect(SCENARIOS_DIRNAME).toBe('scenarios');
  expect(scenariosDir(root)).toBe(path.join(workspaceDir(root), 'scenarios'));
});

test('a scenario id resolves to <id>.json in the scenarios directory', () => {
  expect(scenarioPath(root, 'checkout')).toBe(path.join(workspaceDir(root), 'scenarios', 'checkout.json'));
});
