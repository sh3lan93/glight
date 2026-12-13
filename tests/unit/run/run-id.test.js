'use strict';

const { makeRunId } = require('../../../src/run/run-id');
const { isResultRunId } = require('../../../src/result/store');

describe('makeRunId', () => {
  test('formats the instant as run_YYYYMMDD_HHMMSS in UTC', () => {
    expect(makeRunId(new Date(Date.UTC(2026, 10, 9, 7, 5, 3)))).toBe('run_20261109_070503');
  });

  test('is UTC regardless of the local offset', () => {
    // 23:59:59 UTC on Dec 31 is already the next day east of Greenwich.
    expect(makeRunId(new Date('2026-12-31T23:59:59Z'))).toBe('run_20261231_235959');
  });

  test('is a run id the result store accepts', () => {
    expect(isResultRunId(makeRunId(new Date()))).toBe(true);
  });
});

// #438: `glight suite` mints one id per scenario, never one already taken.
describe('nextFreeRunId', () => {
  const { nextFreeRunId } = require('../../../src/run/run-id');
  const at = new Date(Date.UTC(2026, 11, 5, 10, 59, 58));

  test('is makeRunId when the id is free', () => {
    expect(nextFreeRunId(at, () => false)).toBe(makeRunId(at));
  });

  test('advances one second at a time until the id is free, across a minute', () => {
    const taken = new Set(['run_20261205_105958', 'run_20261205_105959']);
    expect(nextFreeRunId(at, (id) => taken.has(id))).toBe('run_20261205_110000');
  });

  test('is a run id the result store accepts', () => {
    expect(isResultRunId(nextFreeRunId(at, () => false))).toBe(true);
  });
});

// #537: results retention orders runs by the start time their id names.
describe('parseRunId', () => {
  const { parseRunId } = require('../../../src/run/run-id');

  test('reads the UTC instant a run id names', () => {
    expect(parseRunId('run_20261109_070503')).toEqual(new Date(Date.UTC(2026, 10, 9, 7, 5, 3)));
  });

  test('round-trips with makeRunId', () => {
    const at = new Date('2026-12-31T23:59:59Z');
    expect(makeRunId(parseRunId(makeRunId(at)))).toBe(makeRunId(at));
    expect(parseRunId(makeRunId(at)).getTime()).toBe(at.getTime());
  });

  test('refuses a date or time that does not exist', () => {
    expect(parseRunId('run_20261332_000000')).toBeNull();
    expect(parseRunId('run_20260230_120000')).toBeNull();
    expect(parseRunId('run_20261201_246000')).toBeNull();
  });

  test('refuses anything not in the run_YYYYMMDD_HHMMSS shape', () => {
    for (const id of ['login_1', 'run_2026120_100000', 'run_20261201_10000', 'run_20261201-100000',
      'run_20261201_100000x', 'xrun_20261201_100000', 'run_+0261201_100000', '']) {
      expect(parseRunId(id)).toBeNull();
    }
  });

  test('refuses a non-string', () => {
    for (const id of [null, undefined, 20261201, {}, ['run_20261201_100000']]) {
      expect(parseRunId(id)).toBeNull();
    }
  });
});
