'use strict';

// #379: the aware setup guide told the agent to set `engine: legacy` for a
// whole class of apps without looking at the element list first. Both variants
// now give the same check. Guide content has no include mechanism, so the check
// is written twice; this holds the copies together.

const { guideSources } = require('../helpers/guide-sources');
const { headings, requireSection } = require('./markdown');

const SOURCES = guideSources('setup');
const HEADING = 'Device engine (check once a device is connected)';
const SWITCH = 'glight config set engine legacy';
const SWITCH_BLOCK = `\`\`\`\n${SWITCH}\n\`\`\``;

// The section number differs between the variants, so find it by its title.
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

// The shared check is the last paragraph before the command; the aware variant
// puts its Android limit in front of it.
const checkText = (section) => beforeSwitch(section).split('\n\n').pop();

// The first two sentences after the switch command: verify it helped, and
// switch back when it did not.
const recheckText = (section) => section.split(SWITCH_BLOCK)[1].trim().split('. ').slice(0, 2).join('. ');

describe('setup guide — check the element list before switching the engine', () => {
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

    if (source.variant === 'aware') {
      it(`${source.name} limits the check to Android before the switch command`, () => {
        const [limit] = beforeSwitch(engineSection(source)).split('\n\n');
        expect(limit).toMatch(/on Android only/);
      });

      it(`${source.name} does not list Compose as needing the legacy engine`, () => {
        expect(engineSection(source)).not.toMatch(/\bCompose\b/i);
      });
    } else {
      it(`${source.name} has nothing but the check before the switch command`, () => {
        const section = engineSection(source);
        expect(beforeSwitch(section)).toBe(checkText(section));
      });
    }
  }

  // Parity only means something while the guide is still two files.
  (SOURCES.length >= 2 ? it : it.skip)('every source gives the same check and the same re-check', () => {
    const [first, ...rest] = SOURCES.map(engineSection);
    for (const section of rest) {
      expect(checkText(section)).toBe(checkText(first));
      expect(recheckText(section)).toBe(recheckText(first));
    }
  });
});
