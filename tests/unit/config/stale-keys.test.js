'use strict';

const { staleConfigKeys } = require('../../../src/config/stale-keys');

describe('staleConfigKeys (#552)', () => {
  test('a config that still has `mode` reports it, with the unset command as the fix', () => {
    expect(staleConfigKeys({ mode: 'platform-aware', platform: 'android' })).toEqual([
      { id: 'mode', key: 'mode', fix: '`glight config unset mode`' },
    ]);
  });

  test('a config with no stale key reports none', () => {
    expect(staleConfigKeys({ platform: 'android', engine: 'mobilecli' })).toEqual([]);
    expect(staleConfigKeys({})).toEqual([]);
  });

  test('no config, or something that is not an object, reports none', () => {
    expect(staleConfigKeys(null)).toEqual([]);
    expect(staleConfigKeys(undefined)).toEqual([]);
    expect(staleConfigKeys('mode')).toEqual([]);
    expect(staleConfigKeys(['mode'])).toEqual([]);
  });

  test('an unknown key the user added is not flagged', () => {
    expect(staleConfigKeys({ my_note: 'keep me', mode_note: 'x' })).toEqual([]);
  });
});
