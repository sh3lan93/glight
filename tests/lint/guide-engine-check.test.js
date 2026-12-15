'use strict';

// #379: the old aware setup guide told the agent to set `engine: legacy` for a
// whole class of apps without looking at the element list first. Setup is one
// guide now (#547); this holds its engine section to the check: look at the
// element list before the only switch command, and look again after it.

const { guideSources } = require('../helpers/guide-sources');
const { headings, requireSection } = require('./markdown');

const SOURCES = guideSources('setup');
const HEADING = 'Device engine (check once a device is connected)';
const SWITCH = 'glight config set engine legacy';
const SWITCH_BLOCK = `\`\`\`\n${SWITCH}\n\`\`\``;

// The section is numbered, so find it by its title.
function engineSection({ name, emit }) {
  const out = emit();
  // A second switch command anywhere in the guide could bypass the check.
  if (out.split(SWITCH).length !== 2) {
    throw new Error(`${name}: expected exactly one \`${SWITCH}\``);
  }
  const found = headings(out).find((h) => h.text.replace(/^\d+\. /, '') === HEADING);
  return requireSection(out, found ? `## ${found.text}` : `## ${HEADING}`, name);
}

// Everything before the switch command: what the agent does before it decides.
const beforeSwitch = (section) => section.split(SWITCH_BLOCK)[0].trim();

// The check is the last paragraph before the command.
const checkText = (section) => beforeSwitch(section).split('\n\n').pop();

// The first two sentences after the switch command: verify it helped, and
// switch back when it did not.
const recheckText = (section) => section.split(SWITCH_BLOCK)[1].trim().split('. ').slice(0, 2).join('. ');

describe('setup guide — check the element list before switching the engine', () => {
  it('is checked on the single setup guide', () => {
    expect(SOURCES.map((s) => s.variant)).toEqual(['single']);
  });

  for (const source of SOURCES) {
    it(`${source.name} keeps the default and runs the check before the only switch command`, () => {
      const check = checkText(engineSection(source));
      expect(check).toMatch(/^Leave `engine` at its default unless/);
      expect(check).toContain('`glight elements`');
    });

    it(`${source.name} re-runs the check after switching, and switches back when nothing improved`, () => {
      const recheck = recheckText(engineSection(source));
      expect(recheck).toContain('then run `glight elements` again');
      expect(recheck).toMatch(/If nothing improved, switch back with `glight config set engine mobilecli`/);
    });

    it(`${source.name} has nothing but the check before the switch command`, () => {
      const section = engineSection(source);
      expect(beforeSwitch(section)).toBe(checkText(section));
    });
  }
});
