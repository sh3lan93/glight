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
const { configCommands, keysReadBeforeFirstSet } = require('./config-commands');

const SOURCE = guideSource('generate');
const HEADING = '### 7. Save what you learned';
const SAVE_HEADING = '### 6. Save Scenario';
const LEARNED = ['loading_indicators', 'business_domain', 'business_critical_paths'];

// Every key form the guide's own placeholders read for the learned values
// (flat and the older nested `knowledge.` form).
const KEY_FORMS = LEARNED.flatMap((k) => PLACEHOLDER_KEYS[k].keys);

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
    expect(section.indexOf('glight config set')).toBeGreaterThan(0);
    expect(keysReadBeforeFirstSet(section).sort()).toEqual([...KEY_FORMS].sort());
  });

  it('reads and writes no config key but the learned ones', () => {
    const section = learnedSection(out);
    const commands = configCommands(section);
    expect(commands.length).toBeGreaterThan(0);
    expect(commands.filter((c) => !KEY_FORMS.includes(c.key))).toEqual([]);
    expect(commands.filter((c) => c.verb === 'unset')).toEqual([]);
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

  // A set critical-paths list still gains the flow just covered, so the rule
  // that skips a set key must name only the single-value keys (#575 round 2).
  it('skips only a set single-value key, never a set critical-paths list', () => {
    const sentences = learnedSection(out)
      .split(/(?<=\.)\s/)
      .filter((t) => /not proposed/i.test(t));
    expect(sentences.length).toBeGreaterThan(0);
    for (const t of sentences) {
      expect(t).not.toMatch(/business_critical_paths|\bA key\b/);
      expect(t).toContain('`loading_indicators`');
      expect(t).toContain('`business_domain`');
    }
  });

  // Approved decision: write back to the key form that already holds the
  // value, else the flat key. The critical paths are the one key written while
  // a value exists, so both of their forms must have a runnable write.
  it('writes back to the key form that already holds the value', () => {
    const section = learnedSection(out);
    expect(section).toMatch(/under the key form that already holds (it|a value)[^.]*flat key/i);
    const written = configCommands(section).filter((c) => c.verb === 'set').map((c) => c.key);
    expect(written).toEqual(expect.arrayContaining(PLACEHOLDER_KEYS.business_critical_paths.keys));
  });

  // The placeholders read the flat key first, so when both forms hold a list
  // the flat one is the list that must grow (#575 round 2).
  it('appends to the flat list when both forms hold one', () => {
    const [flat] = PLACEHOLDER_KEYS.business_critical_paths.keys;
    expect(flat).toBe('business_critical_paths');
    expect(learnedSection(out)).toMatch(/both forms hold a list[^.]*flat/i);
  });

  it('leaves the config untouched when the user declines', () => {
    expect(learnedSection(out)).toMatch(/declines?[^.]*config[^.]*untouched/i);
  });

  it('keeps proposed values free of OS names', () => {
    expect(learnedSection(out)).toMatch(/free of OS names/i);
  });
});
