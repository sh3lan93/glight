'use strict';

// The retried element read stays inside the failure evidence's limit (#637,
// S11), on a fake clock.

const { readAfterStop } = require('../../../src/run/evidence');
const { DeviceBridge } = require('../../../src/device/bridge');

const BROKEN = 'failed to run uiautomator dump: exit status 255';
const LIMIT = 3000;

beforeEach(() => jest.useFakeTimers({ now: 0 }));
afterEach(() => jest.useRealTimers());

// `reads` are what each json element read does, in order.
function device(reads) {
  const sent = [];
  const call = async (tool) => {
    if (tool !== 'mobile_list_elements_on_screen') return tool === 'mobile_get_screen_size' ? { width: 100, height: 200 } : [];
    sent.push(Date.now());
    return reads[sent.length - 1]();
  };
  // Built under fake timers: its default `sleep` and `now` are the fake ones.
  return { bridge: new DeviceBridge({ call, engine: 'mobilecli' }), sent };
}

const broken = () => Promise.reject(new Error(BROKEN));
const list = () => Promise.resolve([{ text: 'Home', type: 'Button', bounds: [0, 0, 10, 10] }]);

async function read(bridge) {
  let done = null;
  const pending = readAfterStop({ bridge, needElements: true, limitMs: LIMIT }).then((out) => {
    done = { out, at: Date.now() };
  });
  await jest.advanceTimersByTimeAsync(LIMIT * 3);
  await pending;
  return done;
}

test('(a) the second read answers inside the limit: the elements are kept', async () => {
  const d = device([broken, list]);
  const { out, at } = await read(d.bridge);
  expect(out.elements).toHaveLength(1);
  expect(out.timedOut).toBe(false);
  expect(d.sent).toEqual([0, 500]);
  expect(at).toBe(500);
});

test('(b) the second read hangs: timed out at the limit, not at the limit plus the pause', async () => {
  const d = device([broken, () => new Promise(() => {})]);
  const { out, at } = await read(d.bridge);
  expect(out.timedOut).toBe(true);
  expect(out.elements).toBeNull();
  expect(at).toBe(LIMIT);
});

test('(c) the first read fails after the limit: timed out, and no second read is sent', async () => {
  const late = () => new Promise((resolve, reject) => setTimeout(() => reject(new Error(BROKEN)), LIMIT + 10));
  const d = device([late, list]);
  const { out, at } = await read(d.bridge);
  expect(out.timedOut).toBe(true);
  expect(at).toBe(LIMIT);
  expect(d.sent).toHaveLength(1);
});
