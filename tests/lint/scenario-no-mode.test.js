'use strict';

// No scenario in the repo carries a root `mode` key (#551, PRD #546).
//
// The scenario schema has no `mode` field (docs/reference/scenario-schema.md);
// `mode` was a workspace setting in `.glight/config.json`, and 3.0 removes it.
// The repo's scenarios once carried a stray `"mode": "platform-agnostic"` at
// their root, and two scenario guards asserted it, so the fixtures taught the
// opposite of the documented schema.
//
// The corpus is every JSON file git knows (`repoFiles()`), so a scenario added
// in a new folder is read too, not only the folders named below. A file is a
// scenario or subscenario when its root has a `$schema_version` and a `steps`
// array. The one exclusion is `case-study/benchmark/results/`: those files are
// recorded outputs of benchmark runs made on 2.x and are kept as recorded.

const fs = require('fs');
const path = require('path');

const { REPO_ROOT, repoFiles } = require('./docs-corpus');

const RECORDED = 'case-study/benchmark/results/';

// Folders that must each contribute at least one file, so the rule cannot pass
// by reading nothing.
const MUST_READ = [
  'case-study/notesnook/scenarios/',
  'sample-app/scenarios/',
  'sample-app/scenarios/subscenarios/',
  'showcase-app/scenarios/',
  'showcase-app/scenarios/subscenarios/',
];

function parse(rel) {
  try {
    return JSON.parse(fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8'));
  } catch {
    return undefined;
  }
}

const isScenario = (doc) =>
  doc !== null && typeof doc === 'object' && !Array.isArray(doc) &&
  Object.hasOwn(doc, '$schema_version') && Array.isArray(doc.steps);

const scenarios = repoFiles('*.json')
  .filter((rel) => !rel.startsWith(RECORDED))
  .map((rel) => ({ rel, doc: parse(rel) }))
  .filter(({ doc }) => isScenario(doc));

describe('repo scenarios — no root mode key', () => {
  test.each(MUST_READ)('reads at least one scenario directly under %s', (dir) => {
    const here = scenarios.filter(({ rel }) => rel.startsWith(dir) && !rel.slice(dir.length).includes('/'));
    expect(here.length).toBeGreaterThan(0);
  });

  test('no scenario or subscenario has a root mode key', () => {
    expect(scenarios.filter(({ doc }) => Object.hasOwn(doc, 'mode')).map(({ rel }) => rel)).toEqual([]);
  });
});
