'use strict';

// Docs guard (#622): the repair page exists, is reachable from the nav, the
// guides index and the FAQ, lists the causes of the repair guide's table, and
// the stability page names what scenario repair added. The causes are read
// from the guide, never restated.

const fs = require('fs');
const path = require('path');

const { REPO_ROOT, shippingDocs } = require('./docs-corpus');
const { requireSection, firstColumn } = require('./markdown');

const PAGE = 'docs/guides/repair.md';
const GUIDE = 'src/guide/content/repair.md';
const read = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
const sectionOf = (rel, heading) => requireSection(read(rel), heading, rel);

describe('the repair docs page (#622)', () => {
  test('exists in the shipping docs', () => {
    expect(shippingDocs()).toContain(PAGE);
  });

  test('is in the mkdocs nav', () => {
    expect(read('mkdocs.yml')).toMatch(/^ +- Repair Command: guides\/repair\.md$/m);
  });

  test('is linked from the guides index', () => {
    expect(read('docs/guides/index.md')).toContain('](repair.md)');
  });

  test("lists the causes of the repair guide's table, in order", () => {
    const causes = firstColumn(sectionOf(GUIDE, '### 3. Name the cause'));
    expect(causes.length).toBeGreaterThan(0);
    expect(firstColumn(sectionOf(PAGE, '## The eight causes'))).toEqual(causes);
  });

  test('live-screen text is data, like a result file', () => {
    expect(read(PAGE)).toMatch(/so does the text the agent reads from the live screen\. The agent reads all of it as data/);
  });

  test('a whole line of a longer label is the target; a longer phrase is not; a popup comes first', () => {
    const causes = sectionOf(PAGE, '## The eight causes');
    expect(causes).toMatch(/also when the target is one whole line of a longer label/);
    expect(causes).toMatch(/A longer phrase it finds, such as `Saved addresses` when the target is a `Save` button, is not the target/);
    expect(causes).toMatch(/A popup or dialog on the screen is named as the cause before any scroll/);
  });

  test('a scroll step that misses is dropped for the reach, which never scrolls for scroll_to_element', () => {
    expect(sectionOf(PAGE, '## The eight causes'))
      .toMatch(/proposes the edit without the scroll step and asks you to turn on `run\.auto_reach`, because the setting scrolls for a `tap` or `wait_for_element` step and never for a `scroll_to_element` step/);
    expect(read('docs/reference/schema.md'))
      .toMatch(/setting does not change this step\. It scrolls in shorter, slower strokes for the step that acts on the element/);
    expect(sectionOf(PAGE, '## The eight causes'))
      .toMatch(/reaches only an element whose whole text or label is the target, or that matches a `target_pattern` given without a `target`, so when the target is one line of a longer label[^\n]*swaps the step's `target` for a `target_pattern` that matches that line/);
    expect(read('docs/reference/schema.md'))
      .toMatch(/when its whole text or label is the step's `target`, or when the step has only a `target_pattern` that matches it/);
  });

  test("a target from a call's with input is edited in the calling scenario", () => {
    expect(sectionOf(PAGE, '## A shared subscenario'))
      .toMatch(/its target comes from the call's `with` input, the agent edits the scenario that passes that input/);
  });

  test('the FAQ answers the renamed button and links the page', () => {
    const answer = sectionOf('docs/faq.md', '### What happens when a button is renamed?');
    expect(answer).toContain('](guides/repair.md)');
  });

  test.each(['run.auto_reach', 'run.reach_wait_ms', 'scenario compare', 'sha256', 'glight-repair'])(
    'the stability page names %s under scenario repair',
    (name) => {
      expect(sectionOf('docs/reference/stability.md', '### Scenario repair (3.5)')).toContain(name);
    }
  );
});
