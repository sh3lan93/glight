'use strict';

// Boundary guard (#255): the replayability module owns finding codes, severity
// and wording; the action catalog owns which action/field a code is about. So
// cli.js must know no warning code, and replayability.js must name neither the
// launch action nor its field -- both arrive via the catalog marker.

const fs = require('fs');
const path = require('path');
const { CODES } = require('../../src/scenario/replayability');
const { SUBSCENARIO_CODES } = require('../../src/scenario/subscenario-checks');
const { guideSources } = require('../helpers/guide-sources');

const SRC = path.join(__dirname, '..', '..', 'src');
const cliSrc = fs.readFileSync(path.join(SRC, 'cli.js'), 'utf8');
const replaySrc = fs.readFileSync(path.join(SRC, 'scenario', 'replayability.js'), 'utf8');

describe('replay warnings boundary', () => {
  test.each([...Object.keys(CODES), ...Object.keys(SUBSCENARIO_CODES)])('cli.js does not name the code %s', (code) => {
    expect(cliSrc).not.toContain(code);
  });

  test('replayability.js names neither launch_app nor the cold field', () => {
    expect(replaySrc).not.toContain('launch_app');
    expect(replaySrc).not.toContain("'cold'");
    expect(replaySrc).not.toContain('"cold"');
  });
});

// Guides (#255): reasoning is pulled, so the guides are where an agent learns
// what a finding means. Execute must replay literally -- an agent that
// substitutes its own reading of "intent" makes replay nondeterministic.
const lineNaming = (text, code) => text.split('\n').filter((l) => l.includes(code));

describe('replay warnings in guides', () => {
  const executeGuides = guideSources('execute');
  const allGuides = [...executeGuides, ...guideSources('generate')];

  test.each(executeGuides)('$name replays an implicit-launch warning literally', ({ text }) => {
    const lines = lineNaming(text, 'launch_cold_implicit');
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(line).toContain('state_context');
      expect(line).not.toContain('--resume');
      expect(line.toLowerCase()).not.toMatch(/\bintent\b/);
    }
  });

  test.each(allGuides.flatMap((g) => Object.keys(CODES).map((c) => [g.name, c, g.text])))(
    '%s names the code %s',
    (_name, code, text) => {
      expect(text).toContain(code);
    }
  );
});
