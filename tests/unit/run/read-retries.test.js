'use strict';

// The scope that says whose read a retry was (#637, src/run/read-retries.js),
// on its own: a nested `within` hands retries back to the outer collector
// once it ends, a null collector drops them, a failed second read is no
// collector's, and `close` stops listening.

const { readRetryScope, NO_READ_RETRIES } = require('../../../src/run/read-retries');

function fakeBridge() {
  const listeners = new Set();
  return {
    onReadRetried(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    retry: (recovered = true) => {
      for (const fn of listeners) fn({ tool: 'mobile_list_elements_on_screen', recovered });
    },
    listening: () => listeners.size,
  };
}

describe('readRetryScope (#637)', () => {
  test('a nested within gives retries back to the outer collector when it ends', async () => {
    const bridge = fakeBridge();
    const scope = readRetryScope(bridge);
    const got = [];
    await scope.within(() => got.push('outer'), async () => {
      bridge.retry();
      await scope.within(() => got.push('inner'), async () => bridge.retry());
      bridge.retry();
    });
    expect(got).toEqual(['outer', 'inner', 'outer']);
  });

  test('the outer collector is back also when the inner work throws', async () => {
    const bridge = fakeBridge();
    const scope = readRetryScope(bridge);
    const got = [];
    await scope.within(() => got.push('outer'), async () => {
      await expect(scope.within(() => got.push('inner'), async () => { throw new Error('boom'); })).rejects.toThrow('boom');
      bridge.retry();
    });
    expect(got).toEqual(['outer']);
  });

  test('a null collector, no within at all, and a failed second read record nothing', async () => {
    const bridge = fakeBridge();
    const scope = readRetryScope(bridge);
    const got = [];
    bridge.retry();
    await scope.within(() => got.push('step'), async () => {
      await scope.within(null, async () => bridge.retry());
      bridge.retry(false);
    });
    expect(got).toEqual([]);
  });

  test('close stops listening, and a bridge without the hook is tolerated', async () => {
    const bridge = fakeBridge();
    const scope = readRetryScope(bridge);
    expect(bridge.listening()).toBe(1);
    scope.close();
    expect(bridge.listening()).toBe(0);
    const bare = readRetryScope({});
    await expect(bare.within(() => {}, async () => 7)).resolves.toBe(7);
    expect(() => bare.close()).not.toThrow();
    await expect(NO_READ_RETRIES.within(() => {}, async () => 8)).resolves.toBe(8);
  });
});

describe('READ_RETRIED_MESSAGE (#637)', () => {
  test('names the pause from the bridge constant, so the pause is written once', () => {
    const { READ_RETRIED_MESSAGE } = require('../../../src/run/read-retries');
    const { READ_RETRY_PAUSE_MS } = require('../../../src/device/bridge');
    expect(READ_RETRIED_MESSAGE).toContain(`after ${READ_RETRY_PAUSE_MS / 1000} s`);
    expect(READ_RETRIED_MESSAGE).toContain('failed to run uiautomator dump: exit status 255');
  });
});
