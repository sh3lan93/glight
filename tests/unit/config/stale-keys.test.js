'use strict';

const { staleConfigKeys } = require('../../../src/config/stale-keys');

const fix = (key) => `\`glight config unset ${key}\``;
const entry = (key) => ({ id: key, key, fix: fix(key) });

describe('staleConfigKeys (#552, #553)', () => {
  test('a config that still has `mode` reports it, with the unset command as the fix', () => {
    expect(staleConfigKeys({ mode: 'platform-aware', framework: 'flutter' })).toEqual([entry('mode')]);
  });

  // #553: keys only the removed platform-aware guides read.
  test.each([
    ['build_command', { build_command: './gradlew assembleDebug' }],
    ['automation_extras', { automation_extras: 'none' }],
    ['platform', { platform: 'android' }],
    ['knowledge.build_command', { knowledge: { build_command: 'make' } }],
    ['knowledge.automation_extras', { knowledge: { automation_extras: ['x'] } }],
  ])('a config with only `%s` reports it, whatever its value', (key, cfg) => {
    expect(staleConfigKeys(cfg)).toEqual([entry(key)]);
  });

  test('a present key is stale even when its value is null or empty', () => {
    expect(staleConfigKeys({ platform: null })).toEqual([entry('platform')]);
    expect(staleConfigKeys({ knowledge: { build_command: '' } })).toEqual([entry('knowledge.build_command')]);
  });

  test('every stale key together is reported, each once', () => {
    const cfg = {
      mode: 'platform-aware',
      build_command: 'make',
      automation_extras: 'x',
      platform: 'ios',
      knowledge: { build_command: 'make', automation_extras: 'x', architecture: 'mvvm' },
    };
    expect(staleConfigKeys(cfg).map((s) => s.key)).toEqual([
      'mode',
      'build_command',
      'automation_extras',
      'platform',
      'knowledge.build_command',
      'knowledge.automation_extras',
    ]);
  });

  test('a config with no stale key reports none', () => {
    expect(staleConfigKeys({ framework: 'flutter', engine: 'mobilecli', platform_details: 'Android 14' })).toEqual([]);
    expect(staleConfigKeys({})).toEqual([]);
  });

  test('a `knowledge` holding only live keys is not flagged, nor is `knowledge.platform`', () => {
    expect(
      staleConfigKeys({ knowledge: { architecture: 'mvvm', build_system: 'gradle', platform: 'android' } })
    ).toEqual([]);
    expect(staleConfigKeys({ knowledge: 'not an object' })).toEqual([]);
  });

  test('an inherited name is not a present key', () => {
    const knowledge = Object.create({ build_command: 'inherited' });
    expect(staleConfigKeys({ knowledge })).toEqual([]);
    expect(staleConfigKeys(Object.create({ platform: 'android' }))).toEqual([]);
  });

  test('no config, or something that is not an object, reports none', () => {
    expect(staleConfigKeys(null)).toEqual([]);
    expect(staleConfigKeys(undefined)).toEqual([]);
    expect(staleConfigKeys('mode')).toEqual([]);
    expect(staleConfigKeys(['mode'])).toEqual([]);
  });

  test('an unknown key the user added is not flagged', () => {
    expect(staleConfigKeys({ my_note: 'keep me', mode_note: 'x', platform_note: 'y' })).toEqual([]);
  });
});
