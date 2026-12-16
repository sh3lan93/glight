'use strict';

// scenario-store: where top-level scenarios live, built from the workspace
// root, so `glight suite` with no path (#587), the scaffold and
// `glight run <scenario_id>` (#586) name the same directory. The id check
// lives here too (the scenario schema's scenario_id pattern, one path
// segment); the subscenario store reuses it, not restates it.

const path = require('path');

const {
  scenariosDir, scenarioPath, idRefusal, SCENARIOS_DIRNAME,
} = require('../../../src/scenario/scenario-store');
const subscenarioStore = require('../../../src/scenario/subscenario-store');
const { workspaceDir } = require('../../../src/workspace/layout');

const root = path.join(path.sep, 'tmp', 'project');

describe('scenario store', () => {
  test('the scenarios directory is scenarios/ under the workspace', () => {
    expect(SCENARIOS_DIRNAME).toBe('scenarios');
    expect(scenariosDir(root)).toBe(path.join(workspaceDir(root), 'scenarios'));
  });

  test('a scenario id resolves to <id>.json in the scenarios directory', () => {
    expect(scenarioPath(root, 'checkout_flow')).toBe(path.join(workspaceDir(root), 'scenarios', 'checkout_flow.json'));
  });
});

describe('idRefusal: the scenario id check', () => {
  test.each(['demo', 'checkout_flow', 'a1'])('%j is an id', (id) => {
    expect(idRefusal(id)).toBeNull();
  });

  test.each([undefined, null, 3, '', 'Foo', '1abc', 'a/b', '..', 'x.json', 'a-b'])('%j is refused', (id) => {
    expect(typeof idRefusal(id)).toBe('string');
  });

  test('a non-string is refused as not a string', () => {
    expect(idRefusal(3)).toBe('not a string');
  });

  test('the subscenario store uses the same check, not a copy', () => {
    expect(subscenarioStore.idRefusal).toBe(idRefusal);
  });
});
