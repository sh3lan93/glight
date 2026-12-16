'use strict';

// #573: the first generate run in a fresh workspace gathers only the app ID,
// before any device work. This holds the emitted generate guide to that
// section: it reads the config first, falls back to the build files or the
// user, persists with `config set` and reads the value back, and touches no
// other config key.

const { guideSource } = require('../helpers/guide-sources');
const { headings, requireSection } = require('./markdown');
const configSchema = require('../../src/schemas/config_schema.json');
const { PLACEHOLDER_KEYS } = require('../../src/guide/placeholders');

const SOURCE = guideSource('generate');
const HEADING = 'App ID first';
const APP_ID_KEYS = ['android_package', 'ios_bundle_id'];
// Every other top-level config key is something setup asks about.
const OTHER_KEYS = Object.keys(configSchema.properties).filter((k) => !APP_ID_KEYS.includes(k));

const CONFIG_CMD = /glight config (get|set) ([\w.]+)/g;

function appIdSection(out) {
  return requireSection(out, `## ${HEADING}`, SOURCE.name);
}

describe('generate guide — the app ID comes first', () => {
  const out = SOURCE.emit();

  it('has the section as the first ## section, before any device work', () => {
    const level2 = headings(out).filter((h) => h.level === 2);
    expect(level2[0] && level2[0].text).toBe(HEADING);
    const sectionStart = out.indexOf(`## ${HEADING}`);
    expect(sectionStart).toBeLessThan(out.indexOf('## Recording Workflow'));
    expect(sectionStart).toBeLessThan(out.indexOf('glight devices'));
  });

  it('reads the config first, persists on a miss, then reads it back', () => {
    const section = appIdSection(out);
    const firstGet = section.indexOf('glight config get');
    const firstSet = section.indexOf('glight config set');
    expect(firstGet).toBeGreaterThanOrEqual(0);
    expect(firstSet).toBeGreaterThan(firstGet);
    expect(section.indexOf('glight config get', firstSet)).toBeGreaterThan(firstSet);
  });

  // "Known" must mean what the guide's own {{app_package}} placeholder means,
  // so an older workspace with only the nested `app.` keys is not asked again.
  it('decides "known" from exactly the keys the app_package placeholder reads', () => {
    const section = appIdSection(out);
    const beforeSet = section.slice(0, section.indexOf('glight config set'));
    const read = [...beforeSet.matchAll(CONFIG_CMD)].filter((m) => m[1] === 'get').map((m) => m[2]);
    expect([...new Set(read)].sort()).toEqual([...PLACEHOLDER_KEYS.app_package.keys].sort());
  });

  // The build-file recipe is restated from the setup guide's "App identifiers"
  // item so a first generate need not pull the setup guide. Every source and
  // command setup names there must appear here too, so the copies cannot drift.
  it("names every build-file source and command the setup guide's App identifiers item names", () => {
    const setupOut = guideSource('setup').emit();
    const basics = requireSection(setupOut, '## 2. Project basics', 'setup.md');
    const item = basics.slice(basics.indexOf('- **App identifiers**'));
    const spans = [...new Set([...item.matchAll(/`([^`]+)`/g)].map((m) => m[1]))];
    expect(spans.length).toBeGreaterThan(5);
    const section = appIdSection(out);
    expect(spans.filter((s) => !section.includes(`\`${s}\``))).toEqual([]);
  });

  it('confirms when there are several candidates and asks when there is no source', () => {
    const section = appIdSection(out);
    expect(section).toMatch(/several candidates/i);
    expect(section).toMatch(/no build files/i);
    expect(section).toMatch(/ask the user/i);
  });

  it('reads and sets only the app ID keys, and names no other config key', () => {
    const section = appIdSection(out);
    const keys = [...section.matchAll(CONFIG_CMD)].map((m) => m[2]);
    expect(keys.length).toBeGreaterThan(0);
    for (const key of keys) expect(APP_ID_KEYS).toContain(key.replace(/^app\./, ''));
    const named = OTHER_KEYS.filter((k) => new RegExp(`\`${k}\``).test(section));
    expect(named).toEqual([]);
  });
});
