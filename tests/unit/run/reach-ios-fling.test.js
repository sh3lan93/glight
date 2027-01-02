'use strict';

// run.auto_reach against the page the CI iPhone showed (#619, #622): the
// sample app's Home on a 402x874 screen. On iOS a swipe flings the page (it
// travels 2.95x the stroke and keeps sliding after the call returns), so one
// swipe went past a card that was one row below the screen. Driven through
// the real runner and the real DeviceBridge on a fake engine.
//
// The fake page: the list shows y=118..782. Above the grid a 160 pt carousel,
// then two columns of cards 268 pt tall. The engine lists only what is on
// screen, with bounds clipped to the list. A stroke moves the page by a
// multiple of its length (swipe 2.95x, drag 1.4x, as measured), clamped to
// the list's ends. The motion goes on over the next reads: the first read
// after a swipe sees 80% of the travel, after a drag 90%, later reads all.

const fs = require('fs');
const os = require('os');
const path = require('path');

const evaluator = require('../../../src/assertion/evaluator');
const catalog = require('../../../src/device/action-catalog');
const { DeviceBridge } = require('../../../src/device/bridge');
const { ResultStore } = require('../../../src/result/store');
const { runScenario } = require('../../../src/run/runner');
const { runSettings } = require('../../../src/run/settings');
const { makeFakeClock } = require('../../helpers/fake-bridge');

const RUN_ID = 'run_20270102_120000';
const WIDTH = 402;
const HEIGHT = 874;
const LIST = { top: 118, bottom: 782 };
const CAROUSEL = 160;
const ROW = 268;
const MAX_OFFSET = 1104;
const PRODUCTS = [
  ['Wireless Earbuds', '59.99'], ['Smart Watch', '99.00'], ['Bluetooth Speaker', '39.50'], ['Ceramic Mug Set', '24.00'],
  ['Chef Knife', '45.00'], ['Throw Blanket', '29.00'], ['Dune', '14.99'], ['Clean Code', '33.20'],
  ['Atomic Habits', '18.00'], ['Building Blocks', '27.50'], ['Puzzle 1000pc', '16.00'], ['RC Car', '49.99'],
];

let projectRoot;
beforeEach(() => {
  projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-reach-fling-'));
});
afterEach(() => {
  fs.rmSync(projectRoot, { recursive: true, force: true });
});

const raw = (type, label, [x1, y1, x2, y2]) => ({
  type, label, text: null, coordinates: { x: x1, y: y1, width: x2 - x1, height: y2 - y1 },
});

// The element list with the page scrolled `offset` points down.
function listed(offset) {
  const out = [
    raw('Button', null, [354, 66, 402, 114]),
    raw('Button', null, [354, 66, 402, 114]),
    raw('StaticText', '1:31 AM', [58, 22, 90, 42]),
  ];
  const onList = (label, x1, top, x2, height) => {
    const y1 = Math.max(LIST.top, Math.round(LIST.top + top - offset));
    const y2 = Math.min(LIST.bottom, Math.round(LIST.top + top - offset + height));
    if (y2 > y1) out.push(raw('StaticText', label, [x1, y1, x2, y2]));
  };
  onList('Featured', 0, 0, WIDTH, CAROUSEL);
  PRODUCTS.forEach(([name, price], i) => {
    const x1 = i % 2 ? 201 : 0;
    onList(`${name}\n${name[0]}\n${name}\n$${price}`, x1, CAROUSEL + ROW * Math.floor(i / 2), x1 + 201, ROW);
  });
  ['Home', 'Categories', 'More'].forEach((tab, i) => {
    out.push(raw('Button', `${tab}\nTab ${i + 1} of 3`, [134 * i, LIST.bottom, 134 * (i + 1), 840]));
  });
  return out;
}

function fakeEngine() {
  let from = 0;
  let to = 0;
  let firstShare = 1;
  let reads = 0;
  const calls = [];
  const move = (travel, share) => {
    from = to;
    to = Math.min(MAX_OFFSET, Math.max(0, to + travel));
    firstShare = share;
    reads = 0;
  };
  const call = async (tool, args = {}) => {
    calls.push({ tool, args });
    switch (tool) {
      case 'mobile_get_screen_size':
        return `Screen size is ${WIDTH}x${HEIGHT} pixels`;
      case 'mobile_list_available_devices':
        return { devices: [{ id: 'sim-1', platform: 'ios', name: 'iPhone', state: 'online' }] };
      case 'mobile_list_elements_on_screen': {
        if (args.format === 'raw') throw new Error('no raw tree here');
        reads += 1;
        return listed(reads === 1 ? from + (to - from) * firstShare : to);
      }
      case 'mobile_swipe_on_screen':
        move((args.direction === 'up' ? 1 : -1) * 2.95 * args.distance, 0.8);
        return 'ok';
      case 'mobile_drag_on_screen':
        move(1.4 * (args.y1 - args.y2), 0.9);
        return 'ok';
      case 'mobile_save_screenshot':
        fs.writeFileSync(args.saveTo, Buffer.from('89504e470d0a1a0a', 'hex'));
        return 'ok';
      case 'mobile_list_crashes':
        return [];
      default:
        return 'ok';
    }
  };
  return { call, calls, of: (tool) => calls.filter((c) => c.tool === tool) };
}

test('a card one row below the screen is reached on a page that flings after a swipe', async () => {
  const engine = fakeEngine();
  const clock = makeFakeClock();
  const scenario = {
    $schema_version: '2.1', scenario_id: 'demo', app_package: 'com.example.app', assertions: [],
    steps: [{ id: 't', action: 'tap', description: 'd', target_pattern: '^Throw Blanket\n', on_failure: 'fail' }],
  };
  const store = new ResultStore({ runId: RUN_ID, scenarioId: 'demo', projectRoot });
  const bridge = new DeviceBridge({ call: engine.call, engine: 'mobilecli' });
  await runScenario({
    scenario, bridge, store, evaluator, catalog, projectRoot, runId: RUN_ID, clock,
    settings: runSettings({ run: { auto_reach: true } }),
  });
  const result = store.finalize();

  expect((result.steps_executed[0] || {}).error_message || null).toBeNull();
  expect(result.status).toBe('passed');
  expect(result.adjustments.filter((a) => a.kind === 'reached')).toEqual([
    expect.objectContaining({ swipes: 1, message: 'reached pattern /^Throw Blanket\n/ after waiting 5000 ms and 1 swipe up (run.auto_reach)' }),
  ]);
  // One 40% stroke, as a drag: the page travels 489 pt, and the card stands
  // at y 325..593 in the right column.
  expect(engine.of('mobile_drag_on_screen').map((c) => c.args)).toEqual([expect.objectContaining({ x1: 201, y1: 611, x2: 201, y2: 262 })]);
  expect(engine.of('mobile_swipe_on_screen')).toEqual([]);
  expect(engine.of('mobile_click_on_screen_at_coordinates').map((c) => c.args)).toEqual([expect.objectContaining({ x: 302, y: 459 })]);
});
