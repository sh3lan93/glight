'use strict';

// #575: once the scenario is saved, the generate guide offers to save what the
// run taught about the app, so the workspace config fills in as a side effect
// of real work. This holds the emitted guide to that closing step: it comes
// after the save, reads before it writes, proposes only the three learned keys,
// asks before persisting, never overwrites silently, appends critical paths,
// and leaves the config untouched when the user declines.

const { guideSource } = require('../helpers/guide-sources');
const { headings, requireSection } = require('./markdown');
const { PLACEHOLDER_KEYS } = require('../../src/guide/placeholders');

const SOURCE = guideSource('generate');
const HEADING = '### 7. Save what you learned';
const SAVE_HEADING = '### 6. Save Scenario';
const LEARNED = ['loading_indicators', 'business_domain', 'business_critical_paths'];

// Every key form the guide's own placeholders read for the learned values
// (flat and the older nested `knowledge.` form).
const KEY_FORMS = LEARNED.flatMap((k) => PLACEHOLDER_KEYS[k].keys);

const CONFIG_CMD = /glight config (get|set|unset) ([\w.]+)/g;

function learnedSection(out) {
  return requireSection(out, HEADING, SOURCE.name);
}

describe('generate guide — save what you learned', () => {
  const out = SOURCE.emit();

  it('is the step right after Save Scenario', () => {
    const level3 = headings(out).filter((h) => h.level === 3).map((h) => `### ${h.text}`);
    const save = level3.indexOf(SAVE_HEADING);
    expect(save).toBeGreaterThanOrEqual(0);
    expect(level3[save + 1]).toBe(HEADING);
  });

  it('names all three learned keys', () => {
    const section = learnedSection(out);
    for (const key of LEARNED) expect(section).toContain(`\`${key}\``);
  });

  it('reads every key form before the first write', () => {
    const section = learnedSection(out);
    const firstSet = section.indexOf('glight config set');
    expect(firstSet).toBeGreaterThan(0);
    const read = [...section.slice(0, firstSet).matchAll(CONFIG_CMD)]
      .filter((m) => m[1] === 'get')
      .map((m) => m[2]);
    expect([...new Set(read)].sort()).toEqual([...KEY_FORMS].sort());
  });

  it('reads and writes no config key but the learned ones', () => {
    const section = learnedSection(out);
    const keys = [...section.matchAll(CONFIG_CMD)].map((m) => m[2]);
    expect(keys.length).toBeGreaterThan(0);
    expect(keys.filter((k) => !KEY_FORMS.includes(k))).toEqual([]);
    expect(section).not.toMatch(/glight config unset/);
  });

  it('proposes and asks before persisting, and persists only what is accepted', () => {
    const section = learnedSection(out);
    expect(section).toMatch(/propose/i);
    expect(section).toMatch(/ask the user/i);
    expect(section).toMatch(/persist only what the user accepts/i);
    expect(section.search(/ask the user/i)).toBeLessThan(section.indexOf('glight config set'));
  });

  it('never overwrites a set value without asking', () => {
    expect(learnedSection(out)).toMatch(/never overwrite a set value without asking/i);
  });

  it('appends critical paths instead of replacing them', () => {
    const section = learnedSection(out);
    expect(section).toMatch(/append/i);
    expect(section).toMatch(/JSON array/);
  });

  it('leaves the config untouched when the user declines', () => {
    expect(learnedSection(out)).toMatch(/declines?[^.]*config[^.]*untouched/i);
  });

  it('keeps proposed values free of OS names', () => {
    expect(learnedSection(out)).toMatch(/free of OS names/i);
  });
});
