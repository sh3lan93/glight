'use strict';

// `run.auto_reach` (#619): glight run waits for and scrolls to a target that
// is not on screen, and acts on it only when it is the same element the
// scenario names. Driven through the real runner on the fake bridge and the
// fake clock, with a real ResultStore on a temp workspace; the scenarios
// (S1-S34) are the issue's. Screen: 1080x2000.

const fs = require('fs');
const os = require('os');
const path = require('path');

const evaluator = require('../../../src/assertion/evaluator');
const catalog = require('../../../src/device/action-catalog');
const { reachActions, ACTION_CATALOG } = catalog;
const { centerOf, normalize, parseElements } = require('../../../src/device/element-model');
const { parseToolResult } = require('../../../src/device/mobile-mcp-client');
const { ResultStore } = require('../../../src/result/store');
const { toHtml } = require('../../../src/result/html');
const { toJUnit } = require('../../../src/result/junit');
const { runScenario } = require('../../../src/run/runner');
const { runSettings } = require('../../../src/run/settings');
const { handlerFor } = require('../../../src/run/actions');
const { reachApplies, MAX_STOP_READS, STOP_READ_PAUSE_MS } = require('../../../src/run/reach');
const { makeFakeBridge, makeFakeClock, el } = require('../../helpers/fake-bridge');

const RUN_ID = 'run_20270101_120000';
const SIZE = { width: 1080, height: 2000 };

let projectRoot;
beforeEach(() => {
  projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-auto-reach-'));
});
afterEach(() => {
  fs.rmSync(projectRoot, { recursive: true, force: true });
});

// An element at `bounds`, its center derived as the element model does.
const box = (text, bounds, extra = {}) => el(text, { bounds, center: centerOf(bounds), ...extra });
const HOME = box('Home', [0, 100, 1080, 200]);
const checkout = (bounds) => box('Checkout', bounds);
const BELOW = [40, 2400, 1040, 2500];
const NEARER = [40, 2100, 1040, 2200];
const ON = [40, 1500, 1040, 1600];
const ABOVE = [40, -600, 1040, -500];

const step = (id, action, extra = {}) => ({ id, action, description: id, ...extra });
const tap = (target = 'Checkout', extra = {}) => step('t', 'tap', { target, ...extra });

// Run `steps` with `run` merged over { auto_reach: true, poll_ms: 500 }.
// `screens({ n, t, swipes })` answers each element list: n is the 1-based
// list call, t the fake time, swipes how many swipes were made so far; an
// array is answered one per call, the last repeating.
async function exec(steps, {
  screens = [[HOME]], run = {}, timeoutMs = null, methods = {}, screenSize = SIZE, assertions = [], variables,
} = {}) {
  const clock = makeFakeClock();
  const ref = {};
  const elements = typeof screens === 'function'
    ? (n) => screens({ n, t: clock.now(), swipes: strokes(ref.bridge).length })
    : screens;
  const bridge = makeFakeBridge({ elements, screenSize, methods });
  ref.bridge = bridge;
  const sc = {
    $schema_version: '2.1', scenario_id: 'demo', app_package: 'com.example.app', steps, assertions,
    ...(variables ? { variables } : {}),
  };
  const store = new ResultStore({ runId: RUN_ID, scenarioId: sc.scenario_id, projectRoot });
  const r = await runScenario({
    scenario: sc, bridge, store, evaluator, catalog, projectRoot, runId: RUN_ID, clock,
    settings: runSettings({ run: { auto_reach: true, poll_ms: 500, ...run } }, { timeoutMs }),
  });
  const result = store.finalize();
  const reached = result.adjustments.filter((a) => a.kind === 'reached');
  const error = (result.steps_executed[0] || {}).error_message || null;
  return { r, bridge, clock, result, reached, error, status: result.status };
}

// The device calls a step made, without the failure screenshot or the
// crash probe the runner adds after a failure.
const DEVICE_READS = new Set(['listElements', 'getScreenSize', 'swipe', 'scrollStroke', 'tap', 'longPress', 'doubleTap']);
const log = (bridge) => bridge.calls.filter((c) => DEVICE_READS.has(c.method))
  .map((c) => {
    if (c.method === 'swipe') return `swipe ${c.args[0].direction}`;
    return c.method === 'scrollStroke' ? `stroke ${c.args[0].direction}` : c.method;
  });
// Every call that moved the page: the reach's strokes, and any swipe.
const strokes = (bridge) => bridge.calls.filter((c) => c.method === 'swipe' || c.method === 'scrollStroke');
const LOOK = ['listElements', 'getScreenSize'];

describe('S1: off by default', () => {
  const screens = [[HOME, checkout(BELOW)]];
  const offRun = async (run) => {
    const clock = makeFakeClock();
    const bridge = makeFakeBridge({ elements: screens, screenSize: SIZE });
    const store = new ResultStore({ runId: RUN_ID, scenarioId: 'demo', projectRoot });
    await runScenario({
      scenario: { $schema_version: '2.1', scenario_id: 'demo', app_package: 'com.example.app', steps: [tap()], assertions: [] },
      bridge, store, evaluator, catalog, projectRoot, runId: RUN_ID, clock, settings: runSettings(run === null ? null : { run }),
    });
    return { bridge, result: store.finalize(), clock };
  };

  test.each([
    ['absent', null],
    ['false, with reach_wait_ms', { auto_reach: false, reach_wait_ms: 100 }],
  ])('setting %s: one look, no swipe, no wait, today\'s message', async (_name, run) => {
    const { bridge, result, clock } = await offRun(run);
    expect(log(bridge).slice(0, 2)).toEqual(LOOK);
    expect(bridge.of('listElements')).toHaveLength(1);
    expect(strokes(bridge)).toEqual([]);
    expect(clock.now()).toBe(0);
    expect(result.steps_executed[0].error_message).toBe('no element matches target "Checkout" (1 off-screen match ignored); on screen: "Home"');
    expect(result.adjustments).toEqual([]);
  });

  test('absent and false make the same calls; on makes more', async () => {
    const absent = log((await offRun(null)).bridge);
    const off = log((await offRun({ auto_reach: false, reach_wait_ms: 100 })).bridge);
    const on = log((await exec([tap()], { screens })).bridge);
    expect(off).toEqual(absent);
    expect(on.length).toBeGreaterThan(absent.length);
  });
});

describe('S3, S4: a listed target is scrolled to at once', () => {
  test('S3: below the screen: look, stroke, look until stopped, stroke, look until stopped, look again, tap', async () => {
    const screens = ({ swipes }) => [HOME, checkout([BELOW, NEARER, ON][Math.min(swipes, 2)])];
    const { bridge, status, reached, clock } = await exec([tap()], { screens });
    expect(status).toBe('passed');
    expect(log(bridge)).toEqual([...LOOK, 'stroke up', ...LOOK, ...LOOK, 'stroke up', ...LOOK, ...LOOK, ...LOOK, 'tap']);
    expect(bridge.of('tap')[0].args).toEqual([{ x: 540, y: 1550 }]);
    expect(reached).toEqual([{
      step_id: 't', assertion_id: null, kind: 'reached', by: 'glight', swipes: 2, waited_ms: 0,
      message: 'reached "Checkout" after 2 swipes up (run.auto_reach)',
    }]);
    // Only the reads after a stroke slept (one per stroke until the page
    // stopped, and the settle look): no wait before the first swipe.
    expect(clock.now()).toBe(2 * STOP_READ_PAUSE_MS + 500);
  });

  test('S4: above the screen: every swipe is down', async () => {
    const screens = ({ swipes }) => [HOME, checkout(swipes >= 1 ? ON : ABOVE)];
    const { bridge, status, reached } = await exec([tap()], { screens });
    expect(status).toBe('passed');
    expect(strokes(bridge).map((c) => c.args[0].direction)).toEqual(['down']);
    expect(reached[0].message).toBe('reached "Checkout" after 1 swipe down (run.auto_reach)');
  });
});

describe('S5, S22, S23: nothing listed: wait, then scroll down the page', () => {
  test('S5(a): appears at 1500 ms: tapped with no swipe, waited_ms from the clock', async () => {
    const screens = ({ t }) => (t >= 1500 ? [HOME, checkout(ON)] : [HOME]);
    const { bridge, status, reached } = await exec([tap()], { screens, run: { reach_wait_ms: 2000 } });
    expect(status).toBe('passed');
    expect(strokes(bridge)).toEqual([]);
    expect(reached[0]).toMatchObject({ swipes: 0, waited_ms: 1500, message: 'reached "Checkout" after waiting 1500 ms (run.auto_reach)' });
  });

  test('S5(b): never appears while waiting: 2000 ms, then 1 swipe up', async () => {
    const screens = ({ swipes }) => (swipes >= 1 ? [HOME, checkout(ON)] : [HOME]);
    const { bridge, status, reached } = await exec([tap()], { screens, run: { reach_wait_ms: 2000, poll_ms: 700 } });
    expect(status).toBe('passed');
    expect(strokes(bridge).map((c) => c.args[0].direction)).toEqual(['up']);
    expect(reached[0]).toMatchObject({
      swipes: 1, waited_ms: 2000, message: 'reached "Checkout" after waiting 2000 ms and 1 swipe up (run.auto_reach)',
    });
  });

  test('S5: "Checkout history" turning up during the wait is never tapped', async () => {
    const screens = ({ t }) => (t >= 1500 ? [HOME, box('Checkout history', ON)] : [HOME]);
    const { bridge, status, error } = await exec([tap()], { screens, run: { reach_wait_ms: 2000 } });
    expect(status).toBe('failed');
    expect(bridge.of('tap')).toEqual([]);
    expect(error).toContain('refused "Checkout history": not the whole text or label');
  });

  test.each([
    ['S22(a) the step\'s own timeout_ms', { wait_config: { timeout_ms: 800 } }, { reach_wait_ms: 3000 }, null, 800],
    ['S22(b) run.reach_wait_ms', {}, { reach_wait_ms: 3000 }, null, 3000],
    ['S22(c) the default', {}, {}, null, 5000],
    ['S22: run.default_timeout_ms has no effect', {}, { default_timeout_ms: 700 }, null, 5000],
    ['S23(a) reach_wait_ms 0', {}, { reach_wait_ms: 0 }, null, 0],
    ['S23(b) the step\'s 0 wins over 3000', { wait_config: { timeout_ms: 0 } }, { reach_wait_ms: 3000 }, null, 0],
    ['S23(c) --timeout-ms caps it', {}, { reach_wait_ms: 8000 }, 2000, 2000],
  ])('%s', async (_name, extra, run, timeoutMs, wait) => {
    const screens = ({ swipes }) => (swipes >= 1 ? [HOME, checkout(ON)] : [HOME]);
    const { bridge, reached, clock } = await exec([tap('Checkout', extra)], { screens, run, timeoutMs });
    expect(reached[0].waited_ms).toBe(wait);
    // The swipe came once the wait was spent: time before it is the wait.
    const swipeAt = log(bridge).indexOf('stroke up');
    expect(swipeAt).toBeGreaterThan(0);
    if (wait === 0) {
      // A single look, then the swipe, with no poll sleep; then the look
      // that the page stopped and the settle look.
      expect(log(bridge).slice(0, 3)).toEqual([...LOOK, 'stroke up']);
      expect(clock.now()).toBe(STOP_READ_PAUSE_MS + 500);
    }
  });

  test('S22: a miss names the wait it spent', async () => {
    const { error } = await exec([tap('Checkout', { wait_config: { timeout_ms: 800 } })], {
      screens: [[HOME]], run: { reach_wait_ms: 3000 },
    });
    expect(error).toContain('waited 800 ms');
  });
});

describe('S6: every action the setting covers reaches, then does its own job', () => {
  const screens = ({ swipes }) => [HOME, checkout(swipes >= 1 ? ON : BELOW)];
  const CASES = {
    tap: { extra: {}, check: (b) => expect(b.of('tap')[0].args).toEqual([{ x: 540, y: 1550 }]) },
    long_press: { extra: { value: 800 }, check: (b) => expect(b.of('longPress')[0].args).toEqual([{ x: 540, y: 1550, duration: 800 }]) },
    double_tap: { extra: {}, check: (b) => expect(b.of('doubleTap')[0].args).toEqual([{ x: 540, y: 1550 }]) },
    capture_value: {
      extra: { capture_to: 'v' },
      check: (_b, result) => expect(result.captured_variables || result.variables).toEqual(expect.objectContaining({ v: 'Checkout' })),
    },
    wait_for_element: { extra: {}, check: (b) => expect(b.of('tap')).toEqual([]) },
  };

  test('the cases cover exactly the catalog\'s reach set', () => {
    expect(Object.keys(CASES).sort()).toEqual([...reachActions()].sort());
  });

  test.each([...reachActions()])('%s reaches a target below the screen, then acts', async (action) => {
    const { extra, check } = CASES[action];
    const { bridge, status, reached, result } = await exec([step('a', action, { target: 'Checkout', ...extra })], {
      screens, variables: { v: { type: 'string' } },
    });
    expect(status).toBe('passed');
    expect(reached).toHaveLength(1);
    expect(reached[0]).toMatchObject({ step_id: 'a', swipes: 1 });
    check(bridge, result);
  });

  test('wait_for_element: its own budget, never run.reach_wait_ms, then the scroll', async () => {
    const lateScreens = ({ swipes }) => (swipes >= 1 ? [HOME, checkout(ON)] : [HOME]);
    const { reached, status } = await exec(
      [step('w', 'wait_for_element', { target: 'Checkout', wait_config: { timeout_ms: 3000 } })],
      { screens: lateScreens, run: { reach_wait_ms: 100000 } }
    );
    expect(status).toBe('passed');
    expect(reached[0]).toMatchObject({ swipes: 1, waited_ms: 3000 });
  });

  test('wait_for_element with no timeout_ms uses run.default_timeout_ms', async () => {
    const lateScreens = ({ swipes }) => (swipes >= 1 ? [HOME, checkout(ON)] : [HOME]);
    const { reached } = await exec([step('w', 'wait_for_element', { target: 'Checkout' })], {
      screens: lateScreens, run: { default_timeout_ms: 1200, reach_wait_ms: 9000 },
    });
    expect(reached[0].waited_ms).toBe(1200);
  });

  test('wait_for_element: an exact match listed below ends its poll at once', async () => {
    const late = ({ t, swipes }) => {
      if (swipes >= 1) return [HOME, checkout(ON)];
      return t >= 1000 ? [HOME, checkout(BELOW)] : [HOME];
    };
    const { reached, bridge } = await exec(
      [step('w', 'wait_for_element', { target: 'Checkout', wait_config: { timeout_ms: 30000 } })], { screens: late }
    );
    expect(reached[0]).toMatchObject({ swipes: 1, waited_ms: 1000 });
    expect(strokes(bridge)).toHaveLength(1);
  });

  test('wait_for_element: a partial match listed below does not end its poll early', async () => {
    const late = ({ swipes }) => (swipes >= 1 ? [HOME, checkout(ON)] : [HOME, box('Checkout history', BELOW)]);
    const { reached } = await exec(
      [step('w', 'wait_for_element', { target: 'Checkout', wait_config: { timeout_ms: 2000 } })], { screens: late }
    );
    expect(reached[0]).toMatchObject({ swipes: 1, waited_ms: 2000 });
  });

  test('S23(d): wait_for_element\'s budget is capped by --timeout-ms, then the scroll', async () => {
    const lateScreens = ({ swipes }) => (swipes >= 1 ? [HOME, checkout(ON)] : [HOME]);
    const { reached } = await exec(
      [step('w', 'wait_for_element', { target: 'Checkout', wait_config: { timeout_ms: 10000 } })],
      { screens: lateScreens, timeoutMs: 2000 }
    );
    expect(reached[0]).toMatchObject({ swipes: 1, waited_ms: 2000 });
  });

  test('wait_for_element finding it on screen within its budget: partial rule, no reach, no extra look', async () => {
    const late = ({ t }) => (t >= 1000 ? [HOME, box('Checkout history', ON)] : [HOME]);
    const { reached, status, bridge } = await exec([step('w', 'wait_for_element', { target: 'Checkout' })], { screens: late });
    expect(status).toBe('passed');
    expect(reached).toEqual([]);
    // Looks at 0, 500, 1000: the hit ends it with no look after.
    expect(bridge.of('listElements')).toHaveLength(3);
  });
});

describe('S8: reaching runs on the last attempt only', () => {
  test('attempts 1 and 2 look once each; the swipes come after the second backoff', async () => {
    const screens = ({ swipes }) => [HOME, checkout(swipes >= 1 ? ON : BELOW)];
    const { bridge, result, reached } = await exec(
      [tap('Checkout', { retry_policy: { max_attempts: 3, backoff_ms: 100 } })], { screens }
    );
    expect(log(bridge)).toEqual([...LOOK, ...LOOK, ...LOOK, 'stroke up', ...LOOK, ...LOOK, ...LOOK, 'tap']);
    expect(result.steps_executed[0].retry_count).toBe(2);
    expect(reached).toHaveLength(1);
    expect(result.adjustments.map((a) => a.kind).sort()).toEqual(['reached', 'retried']);
  });
});

describe('near misses: the element after a scroll is the same element', () => {
  test('S9: with "Save" gone, "Saved addresses" is never tapped', async () => {
    const screens = ({ swipes }) => [HOME, box('Saved addresses', swipes >= 1 ? ON : BELOW)];
    const { bridge, status, reached, error } = await exec([tap('Save')], { screens });
    expect(status).toBe('failed');
    expect(bridge.of('tap')).toEqual([]);
    expect(reached).toEqual([]);
    expect(error).toContain('refused "Saved addresses": not the whole text or label');
  });

  test.each([
    ['(a) text in another case', { text: 'checkout' }, true],
    ['(b) empty text, label in capitals', { text: '', accessibility_label: 'CHECKOUT' }, true],
    ['(c) a trailing space', { text: 'Checkout ' }, true],
    ['(d) more text', { text: 'Checkout now' }, false],
    ['(e) a space inside', { text: 'Check out' }, false],
  ])('S10 %s', async (_name, fields, tapped) => {
    const screens = ({ swipes }) => [HOME, box('x', swipes >= 1 ? ON : BELOW, fields)];
    // Listed below by a whole match, so the loop swipes; the element it finds decides.
    const listed = ({ swipes }) => (swipes >= 1 ? screens({ swipes }) : [HOME, checkout(BELOW)]);
    const { bridge, error } = await exec([tap()], { screens: listed });
    expect(bridge.of('tap')).toHaveLength(tapped ? 1 : 0);
    // (d) contains the target, so it is a refused partial match; (e) does not
    // match at all, so it is named among what is on screen.
    if (!tapped) expect(error).toContain(fields.text === 'Checkout now'
      ? 'refused "Checkout now": not the whole text or label'
      : 'on screen: "Home", "Check out"');
  });

  test('S11: two separate whole matches after a scroll: refused, never the first', async () => {
    const screens = ({ swipes }) => (swipes >= 1
      ? [box('Checkout', [0, 200, 1080, 300]), checkout(ON)]
      : [HOME, checkout(BELOW)]);
    const { bridge, status, reached, error, result } = await exec([tap()], { screens });
    expect(status).toBe('failed');
    expect(bridge.of('tap')).toEqual([]);
    expect(reached).toEqual([]);
    expect(result.adjustments.map((a) => a.kind)).not.toContain('first_of_many');
    expect(error).toContain('"Checkout" at [0,200,1080,300] and "Checkout" at [40,1500,1040,1600]: more than one element');
  });

  test('S12: a clipped match is not tapped at its visible part; the next swipe brings it in', async () => {
    const screens = ({ swipes }) => [HOME, checkout([BELOW, [40, 1950, 1040, 2050], ON][Math.min(swipes, 2)])];
    const { bridge, reached } = await exec([tap()], { screens });
    expect(bridge.of('tap')).toHaveLength(1);
    expect(bridge.of('tap')[0].args).toEqual([{ x: 540, y: 1550 }]);
    expect(reached[0].swipes).toBe(2);
  });

  test('S12: a stop rule first: the clipped match is named', async () => {
    const screens = ({ swipes }) => [HOME, checkout(swipes >= 1 ? [40, 1950, 1040, 2050] : BELOW)];
    const { bridge, error } = await exec([tap()], { screens, run: { scroll_max_swipes: 1 } });
    expect(bridge.of('tap')).toEqual([]);
    expect(error).toMatch(/^target "Checkout" cannot be acted on: "Checkout" at \[40,1950,1040,2050\] is only partly on screen; on screen: /);
  });

  test.each([
    ['(a) Order #42', { target_pattern: '^Order #\\d+$' }, 'Order #42', true],
    ['(a) Order #42 details', { target_pattern: '^Order #\\d+$' }, 'Order #42 details', false],
    ['(b) Total fails the pattern', { target: 'Total', target_pattern: '\\$\\d+' }, 'Total', false],
    ['(b) Total $10 fails the whole text', { target: 'Total', target_pattern: '\\$\\d+' }, 'Total $10', false],
  ])('S13 %s', async (_name, targets, text, tapped) => {
    const screens = ({ swipes }) => (swipes >= 1 ? [HOME, box(text, ON)] : [HOME]);
    const { bridge } = await exec([step('t', 'tap', targets)], { screens, run: { reach_wait_ms: 0 } });
    expect(bridge.of('tap')).toHaveLength(tapped ? 1 : 0);
  });

  test('S13: a pattern-only success names the pattern', async () => {
    const screens = ({ swipes }) => (swipes >= 1 ? [HOME, box('Order #42', ON)] : [HOME]);
    const { reached } = await exec([step('t', 'tap', { target_pattern: '^Order #\\d+$' })], { screens, run: { reach_wait_ms: 0 } });
    expect(reached[0].message).toBe('reached pattern /^Order #\\d+$/ after 1 swipe up (run.auto_reach)');
  });

  test('S14: on screen at the first look: today\'s partial rule, same calls as off', async () => {
    const screens = [[HOME, box('Saved addresses', ON)]];
    const on = await exec([tap('Save')], { screens });
    const off = await exec([tap('Save')], { screens, run: { auto_reach: false } });
    expect(on.status).toBe('passed');
    expect(on.bridge.of('tap')[0].args).toEqual([{ x: 540, y: 1550 }]);
    expect(log(on.bridge)).toEqual(log(off.bridge));
    expect(on.reached).toEqual([]);
  });
});

describe('S15, S16: stopping, and what a miss says', () => {
  test('S15(a): the list did not change after a swipe: the loop stops', async () => {
    const { bridge, error } = await exec([tap()], { screens: [[HOME, checkout(BELOW)]] });
    expect(strokes(bridge)).toHaveLength(1);
    expect(error).toBe('no element matches target "Checkout" (1 off-screen match ignored); on screen: "Home" '
      + '(run.auto_reach: after 1 swipe up, no wait; stopped: the screen stopped changing)');
  });

  test('S15(a), review round 1: a stale list right after a swipe is looked at again before the loop stops', async () => {
    // A real engine can answer the first look after a swipe with the tree from
    // before it. The fake answers that look, and the one that takes the page
    // for stopped, with the old list and the next ones with the new: the loop
    // looks once more, run.poll_ms later, and goes on.
    let afterSwipe = 0;
    let seenSwipes = 0;
    const screens = ({ swipes }) => {
      if (swipes !== seenSwipes) { seenSwipes = swipes; afterSwipe = 0; }
      if (swipes === 0) return [HOME, checkout(BELOW)];
      afterSwipe += 1;
      return afterSwipe <= 2 ? [HOME, checkout(BELOW)] : [HOME, checkout(ON)];
    };
    const { bridge, status, reached, clock } = await exec([tap()], { screens });
    expect(status).toBe('passed');
    // look, swipe, two stale looks, the two looks again, the stopped-moving
    // look, tap.
    expect(log(bridge)).toEqual([...LOOK, 'stroke up', ...LOOK, ...LOOK, ...LOOK, ...LOOK, ...LOOK, 'tap']);
    expect(bridge.of('tap')[0].args).toEqual([{ x: 540, y: 1550 }]);
    // The look again counts in neither swipes nor waited_ms.
    expect(reached[0]).toMatchObject({ swipes: 1, waited_ms: 0 });
    // poll_ms (500) before the look again and before the stopped-moving look,
    // and STOP_READ_PAUSE_MS before each second read of the two waits for the
    // page to stop.
    expect(clock.now()).toBe(1000 + 2 * STOP_READ_PAUSE_MS);
  });

  test('S15(a), review round 1: a list still unchanged at the look again stops the loop', async () => {
    const { bridge, error } = await exec([tap()], { screens: [[HOME, checkout(BELOW)]] });
    expect(strokes(bridge)).toHaveLength(1);
    // The first look, then two looks after the swipe and two again.
    expect(bridge.of('listElements')).toHaveLength(5);
    expect(error).toContain('stopped: the screen stopped changing');
  });

  test('S15(b): run.scroll_max_swipes: 3 runs out after exactly 3 swipes', async () => {
    const screens = ({ swipes }) => [HOME, checkout([40, 2400 - swipes, 1040, 2500 - swipes])];
    const { bridge, error } = await exec([tap()], { screens, run: { scroll_max_swipes: 3 } });
    expect(strokes(bridge)).toHaveLength(3);
    expect(error).toContain('(run.auto_reach: after 3 swipes up, no wait; stopped: run.scroll_max_swipes)');
  });

  test('S15(c): run.scroll_max_swipes: 0 makes no swipe, after the wait', async () => {
    const { bridge, error } = await exec([tap()], { screens: [[HOME]], run: { scroll_max_swipes: 0, reach_wait_ms: 1000 } });
    expect(strokes(bridge)).toEqual([]);
    expect(error).toContain('(run.auto_reach: no swipe, waited 1000 ms; stopped: run.scroll_max_swipes)');
  });

  test.each(['scrollStroke', 'listElements'])('S15: a device error in a %s propagates as it was thrown', async (method) => {
    const methods = {
      scrollStroke: method === 'scrollStroke' ? () => { throw new Error('device gone'); } : () => null,
      listElements: (_a, n) => {
        if (method === 'listElements' && n === 2) throw new Error('device gone');
        return [HOME, checkout(BELOW)];
      },
    };
    const { error } = await exec([tap()], { methods, screens: [[HOME]] });
    expect(error).toBe('device gone');
  });

  test('S16(a): evidence is the last look after the last swipe: off_screen, no extra call', async () => {
    const screens = ({ swipes }) => [HOME, checkout([40, 2400 - swipes * 10, 1040, 2500 - swipes * 10])];
    const { bridge, result } = await exec([tap()], { screens, run: { scroll_max_swipes: 3 } });
    const entry = result.failure_evidence.failures[0];
    expect(entry.target_state).toBe('off_screen');
    expect(entry.elements.find((e) => e.text === 'Checkout').bounds).toEqual([40, 2370, 1040, 2470]);
    // The first look and two after each of three swipes, nothing after.
    expect(bridge.of('listElements')).toHaveLength(7);
  });

  test('S16(b): not in the last list: not_listed', async () => {
    const screens = ({ swipes }) => (swipes === 0 ? [HOME, checkout(BELOW)] : [box(`Row ${swipes}`, ON)]);
    const { result } = await exec([tap()], { screens, run: { scroll_max_swipes: 2 } });
    expect(result.failure_evidence.failures[0].target_state).toBe('not_listed');
  });

  test('S16(c): only a refused partial match on screen: on_screen, and the message names it', async () => {
    const screens = ({ swipes }) => [HOME, box('Saved addresses', swipes >= 1 ? ON : BELOW)];
    const { result, error } = await exec([tap('Save')], { screens });
    expect(result.failure_evidence.failures[0].target_state).toBe('on_screen');
    expect(error).toContain('refused "Saved addresses"');
  });

  test('S16: a look that times out stops the loop with timed_out', async () => {
    const { callTimeoutError } = require('../../../src/device/device-call');
    const methods = {
      listElements: (_a, n) => {
        if (n === 2) throw callTimeoutError('mobile_list_elements_on_screen', 1000);
        return [HOME, checkout(BELOW)];
      },
    };
    const { bridge, result } = await exec([tap()], { methods });
    expect(strokes(bridge)).toHaveLength(1);
    expect(result.failure_evidence.failures[0].timed_out).toBe(true);
  });
});

describe('S17, S18: up and down only', () => {
  test('S17: behind a dialog or the keyboard: only looks, up/down swipes and the one action', async () => {
    const screens = ({ swipes }) => [box('Allow', [0, 800, 1080, 900]), box('Keyboard', [0, 1400, 1080, 2000]),
      checkout(swipes >= 1 ? [40, 900, 1040, 1000] : BELOW)];
    const { bridge } = await exec([tap()], { screens, run: { reach_wait_ms: 1000 } });
    const allowed = new Set(['listElements', 'getScreenSize', 'scrollStroke', 'tap']);
    expect(bridge.calls.map((c) => c.method).filter((m) => !allowed.has(m))).toEqual([]);
    expect(strokes(bridge).every((c) => ['up', 'down'].includes(c.args[0].direction))).toBe(true);
    expect(bridge.of('tap')).toEqual([{ method: 'tap', args: [{ x: 540, y: 950 }] }]);
  });

  test('S17: a miss also makes only looks and up/down swipes', async () => {
    const { bridge } = await exec([tap()], { screens: [[HOME]], run: { reach_wait_ms: 1000 } });
    const seen = new Set(bridge.calls.map((c) => c.method));
    for (const m of ['pressButton', 'tap', 'type', 'pressSemantic', 'longPress', 'doubleTap']) expect(seen.has(m)).toBe(false);
  });

  const BESIDE = [1200, 800, 2200, 900];
  test('S18(a): beside the screen, moves on screen at 300 ms: waits, taps, no swipe', async () => {
    const screens = ({ t }) => [HOME, checkout(t >= 300 ? [40, 800, 1040, 900] : BESIDE)];
    const { bridge, reached } = await exec([tap()], { screens, run: { poll_ms: 100 } });
    expect(strokes(bridge)).toEqual([]);
    expect(reached[0]).toMatchObject({ swipes: 0, waited_ms: 300 });
  });

  test('S18(b): stays beside: full wait, scrolls down the page, fails saying it is beside', async () => {
    const { bridge, error } = await exec([tap()], { screens: [[HOME, checkout(BESIDE)]], run: { reach_wait_ms: 1000 } });
    expect(strokes(bridge).map((c) => c.args[0].direction)).toEqual(['up']);
    expect(error).toContain('a match is listed beside the screen');
    expect(error).toContain('waited 1000 ms');
  });

  test('S18(c): a whole match below wins at once over one beside', async () => {
    const screens = ({ swipes }) => [HOME, checkout(BESIDE), checkout(swipes >= 1 ? ON : BELOW)];
    const { bridge, reached, clock } = await exec([tap()], { screens });
    expect(strokes(bridge).map((c) => c.args[0].direction)).toEqual(['up']);
    expect(reached[0]).toMatchObject({ swipes: 1, waited_ms: 0 });
    expect(clock.now()).toBe(STOP_READ_PAUSE_MS + 500);
  });
});

describe('S19, S20, S21: where it never applies', () => {
  const screens = [[HOME, checkout(BELOW)]];

  test('S19(a): an element_visible assertion fails as today, no swipe', async () => {
    const { bridge, reached, result } = await exec([step('s', 'press_back')], {
      screens,
      assertions: [{ id: 'v', after_step: 's', type: 'element_visible', description: 'd', element_description: 'Checkout' }],
    });
    expect(strokes(bridge)).toEqual([]);
    expect(reached).toEqual([]);
    expect(result.assertion_results[0].status).toBe('failed');
  });

  test('S19(b): an element_visible condition reads false: the step is skipped', async () => {
    const { bridge, result } = await exec([tap('Checkout', { condition: { type: 'element_visible', element_description: 'Checkout' } })], { screens });
    expect(strokes(bridge)).toEqual([]);
    expect(result.steps_executed[0].status).toBe('skipped');
  });

  test('S19(c): wait_for_element_gone passes at once', async () => {
    const { bridge, status } = await exec([step('g', 'wait_for_element_gone', { target: 'Checkout' })], { screens });
    expect(status).toBe('passed');
    expect(strokes(bridge)).toEqual([]);
  });

  test.each([
    ['(a) optional: true', { optional: true }],
    ['(b) on_failure: skip', { on_failure: 'skip' }],
  ])('S20%s: no swipe, no wait, failure_skipped, not reached', async (_name, extra) => {
    const { bridge, result, clock } = await exec([tap('Checkout', extra), step('after', 'tap', { target: 'Home' })], { screens });
    expect(strokes(bridge)).toEqual([]);
    expect(clock.now()).toBe(0);
    expect(result.adjustments.map((a) => a.kind)).toEqual(['failure_skipped']);
    expect(result.steps_executed[1].status).toBe('passed');
  });

  // Every catalog action outside the reach set that a simple step can run,
  // with the fields it needs; the same bridge log on and off.
  const SIMPLE = {
    type: { value: 'hi' },
    swipe: { value: 'up' },
    scroll_to_element: { target: 'Checkout' },
    press_button: { value: 'home' },
    open_url: { value: 'https://example.com' },
    launch_app: {},
    wait_for_element_gone: { target: 'Checkout' },
    wait_for_loading_complete: {},
  };
  const outside = Object.keys(ACTION_CATALOG).filter((a) => {
    const entry = ACTION_CATALOG[a];
    return !reachActions().has(a) && entry.requiresTarget !== undefined && entry.resolution !== 'unsupported' &&
      a !== 'run_scenario' && handlerFor(a) !== undefined;
  });

  test('S21: the case table names every action outside the set but the semantic ones', () => {
    const semantic = outside.filter((a) => ACTION_CATALOG[a].resolution === 'semantic');
    expect(outside.filter((a) => !semantic.includes(a)).sort()).toEqual(Object.keys(SIMPLE).sort());
    expect(semantic.length).toBeGreaterThan(0);
  });

  test.each(outside)('S21: %s makes the same calls with the setting on and off', async (action) => {
    const extra = SIMPLE[action] || {};
    const sc = [step('a', action, { ...extra, wait_config: { timeout_ms: 1000 } })];
    const on = await exec(sc, { screens: [[HOME]] });
    fs.rmSync(path.join(projectRoot, '.glight'), { recursive: true, force: true });
    const off = await exec(sc, { screens: [[HOME]], run: { auto_reach: false } });
    // The failure evidence's read carries its deadline (#637), a clock time.
    const calls = (b) => b.calls.map(({ method, args }) => ({ method, args: args.map((a) => (a && a.deadline ? {} : a)) }));
    expect(calls(on.bridge)).toEqual(calls(off.bridge));
    expect(on.reached).toEqual([]);
  });

  // The gate itself, not only the handlers that call it: a handler outside
  // the set that one day resolves through the reach must still not scroll.
  test('S21: the gate refuses every catalog action outside the set, on a last attempt with the setting on', () => {
    const ctx = { settings: { autoReach: true }, finalAttempt: true };
    const all = Object.keys(ACTION_CATALOG);
    const refused = all.filter((a) => !reachActions().has(a));
    expect(refused.length).toBeGreaterThan(0);
    expect(refused.filter((a) => reachApplies({ action: a, target: 'Checkout' }, ctx))).toEqual([]);
    expect([...reachActions()].filter((a) => !reachApplies({ action: a, target: 'Checkout' }, ctx))).toEqual([]);
  });
});

describe('S27: clean and failed runs', () => {
  test('(a) every target on screen at the first look: adjustments []', async () => {
    const { result } = await exec([tap()], { screens: [[HOME, checkout(ON)]] });
    expect(result.adjustments).toEqual([]);
  });

  test('(b) a reach then a later failure keeps the reached entry', async () => {
    const screens = ({ swipes }) => [HOME, checkout(swipes >= 1 ? ON : BELOW)];
    const { result, status } = await exec([tap(), step('boom', 'tap', { target: 'Nowhere', wait_config: { timeout_ms: 0 } })], {
      screens,
    });
    expect(status).toBe('failed');
    expect(result.adjustments.map((a) => [a.step_id, a.kind])).toEqual([['t', 'reached']]);
  });
});

describe('S32: a match inside another match is the same element', () => {
  const BUTTON = [40, 600, 1040, 740];
  const TEXT = [70, 640, 330, 710];
  const general = (bounds, extra = {}) => box('General', bounds, extra);
  const reachOnto = (onScreen) => ({ swipes }) => (swipes >= 1 ? [HOME, ...onScreen] : [HOME, general(BELOW)]);

  test('(a) the recorded iOS row: the button listed first is tapped, one reached, no first_of_many', async () => {
    const FX = path.join(__dirname, '..', '..', 'fixtures', 'device', 'focused-field-1.0.15', 'ios-sim.uikit-search-emptied.txt');
    const row = normalize(parseElements(parseToolResult({ content: [{ type: 'text', text: fs.readFileSync(FX, 'utf8') }] })));
    const generals = row.filter((e) => e.accessibility_label === 'General');
    expect(generals.map((e) => e.type)).toEqual(['Button', 'StaticText']);
    const below = row.map((e) => ({ ...e, bounds: [e.bounds[0], e.bounds[1] + 2000, e.bounds[2], e.bounds[3] + 2000] }));
    const screens = ({ swipes }) => (swipes >= 1 ? row : below);
    const { bridge, reached, result } = await exec([tap('General')], { screens, screenSize: { width: 402, height: 874 } });
    expect(reached).toHaveLength(1);
    expect(bridge.of('tap')[0].args).toEqual([{ x: generals[0].center[0], y: generals[0].center[1] }]);
    expect(result.adjustments.map((a) => a.kind)).toEqual(['reached']);
  });

  test('(b) the same two in the other order: the text listed first is tapped', async () => {
    const { bridge, reached } = await exec([tap('General')], { screens: reachOnto([general(TEXT), general(BUTTON)]) });
    expect(reached).toHaveLength(1);
    expect(bridge.of('tap')[0].args).toEqual([{ x: 200, y: 675 }]);
  });

  test.each([
    ['(c) the pair and a second button', [general(BUTTON), general(TEXT), general([40, 1000, 1040, 1140])]],
    ['(d) two overlapping, neither inside the other', [general([40, 600, 700, 740]), general([400, 650, 1040, 800])]],
  ])('%s: refused as two elements', async (_name, onScreen) => {
    const { bridge, error } = await exec([tap('General')], { screens: reachOnto(onScreen) });
    expect(bridge.of('tap')).toEqual([]);
    expect(error).toContain('more than one element');
  });

  test('(e) the outer one clipped, the inner fully on screen: not accepted yet; the loop goes on', async () => {
    const screens = ({ swipes }) => {
      if (swipes === 0) return [HOME, general(BELOW)];
      if (swipes === 1) return [HOME, general([40, 1900, 1040, 2040]), general([70, 1920, 330, 1990])];
      return [HOME, general(BUTTON), general(TEXT)];
    };
    const { bridge, reached } = await exec([tap('General')], { screens });
    expect(reached[0].swipes).toBe(2);
    expect(bridge.of('tap')[0].args).toEqual([{ x: 540, y: 670 }]);
  });
});

describe('S33: the exact name listed more than once out of sight', () => {
  const save = (bounds) => box('Save', bounds);
  test.each([
    ['(a) one above, one below', [save(ABOVE), save(BELOW)]],
    ['(b) two below, 300 apart', [save(BELOW), save([40, 2700, 1040, 2800])]],
  ])('%s: fails with no swipe and no wait, naming both', async (_name, listed) => {
    const { bridge, error, clock } = await exec([tap('Save')], { screens: [[HOME, ...listed]] });
    expect(strokes(bridge)).toEqual([]);
    expect(bridge.of('tap')).toEqual([]);
    expect(clock.now()).toBe(0);
    const [a, b] = listed.map((e) => `"Save" at [${e.bounds.join(',')}]`);
    expect(error).toContain(`${a} and ${b}: more than one element matches out of sight`);
    expect(error).toContain('no swipe, no wait');
  });

  test('(c) Save below and Saved addresses above: swipes up towards Save', async () => {
    const screens = ({ swipes }) => [HOME, box('Saved addresses', ABOVE), save(swipes >= 1 ? ON : BELOW)];
    const { bridge, reached } = await exec([tap('Save')], { screens });
    expect(strokes(bridge).map((c) => c.args[0].direction)).toEqual(['up']);
    expect(reached).toHaveLength(1);
  });

  test('(d) only Saved addresses below: nothing listed: waits, scrolls down, refuses it', async () => {
    const screens = ({ swipes }) => [HOME, box('Saved addresses', swipes >= 1 ? ON : BELOW)];
    const { bridge, error } = await exec([tap('Save')], { screens, run: { reach_wait_ms: 1000 } });
    expect(strokes(bridge)[0].args[0].direction).toBe('up');
    expect(error).toContain('waited 1000 ms');
    expect(error).toContain('refused "Saved addresses": not the whole text or label');
  });

  test('(e) a button Save with a text Save inside, below: one element, scrolled to', async () => {
    const screens = ({ swipes }) => (swipes >= 1
      ? [HOME, save([40, 1500, 1040, 1640]), save([70, 1540, 330, 1610])]
      : [HOME, save([40, 2400, 1040, 2540]), save([70, 2440, 330, 2510])]);
    const { reached, clock } = await exec([tap('Save')], { screens });
    expect(reached[0].swipes).toBe(1);
    expect(clock.now()).toBe(STOP_READ_PAUSE_MS + 500);
  });

  test('two matches that appear after a swipe stop the loop too', async () => {
    const screens = ({ swipes }) => (swipes >= 1 ? [HOME, save(BELOW), save([40, 2700, 1040, 2800])] : [HOME, save(BELOW)]);
    const { bridge, error } = await exec([tap('Save')], { screens });
    expect(strokes(bridge)).toHaveLength(1);
    expect(error).toContain('more than one element matches out of sight');
  });
});

describe('S34: a reached element is acted on only once it has stopped moving', () => {
  // After one swipe the element is on screen; `after(k)` is where the look k
  // after the page was taken for stopped lists it (k = 0 is the two looks that
  // agree and first accept it).
  const moving = (after, others = () => []) => ({ n, swipes }) => {
    if (swipes === 0) return [HOME, checkout(BELOW)];
    // List calls: 1 = first look, 2 and 3 = after the swipe, until the page
    // stops; k counts from there.
    const k = Math.max(0, n - 3);
    const at = after(k);
    return [HOME, ...(at ? [checkout(at)] : []), ...others(k)];
  };

  test('(a) the same bounds: one extra look, then the tap', async () => {
    const { bridge, reached } = await exec([tap()], { screens: moving(() => ON) });
    expect(log(bridge)).toEqual([...LOOK, 'stroke up', ...LOOK, ...LOOK, ...LOOK, 'tap']);
    expect(reached[0]).toMatchObject({ swipes: 1, waited_ms: 0 });
  });

  test('(b) 120 higher twice in a row, another button where it was: tapped at the final place', async () => {
    const UP = [40, 1380, 1040, 1480];
    const { bridge, reached } = await exec([tap()], {
      screens: moving((k) => (k === 0 ? ON : UP), (k) => (k >= 1 ? [box('Delete account', ON)] : [])),
    });
    expect(bridge.of('listElements')).toHaveLength(5);
    expect(bridge.of('tap')[0].args).toEqual([{ x: 540, y: 1430 }]);
    expect(reached[0]).toMatchObject({ swipes: 1, waited_ms: 0 });
  });

  test('(c) moves at every look: 5 extra looks, fails saying it was still moving, taps nothing', async () => {
    const { bridge, error, reached } = await exec([tap()], { screens: moving((k) => [40, 1500 - k * 10, 1040, 1600 - k * 10]) });
    expect(bridge.of('tap')).toEqual([]);
    expect(reached).toEqual([]);
    // The first look, the two looks after the swipe, and 5 extra looks.
    expect(bridge.of('listElements')).toHaveLength(8);
    expect(error).toContain('was still moving after 5 more looks');
  });

  test('(d) a second separate Checkout at the next look: refused as two', async () => {
    const { bridge, error } = await exec([tap()], {
      screens: moving(() => ON, (k) => (k >= 1 ? [box('Checkout', [0, 200, 1080, 300])] : [])),
    });
    expect(bridge.of('tap')).toEqual([]);
    expect(error).toContain('more than one element');
  });

  test('(e) gone at the next look: the loop goes on within its stop rules', async () => {
    // Accepted after swipe 1, gone at the settle look, then reached after swipe 2.
    const screens = ({ n, swipes }) => {
      if (swipes === 0) return [HOME, checkout(BELOW)];
      if (swipes === 1) return n <= 3 ? [HOME, checkout(ON)] : [HOME];
      return [HOME, checkout([40, 900, 1040, 1000])];
    };
    const { bridge, reached } = await exec([tap()], { screens });
    expect(log(bridge)).toEqual([...LOOK, 'stroke up', ...LOOK, ...LOOK, ...LOOK, 'stroke up', ...LOOK, ...LOOK, ...LOOK, 'tap']);
    expect(bridge.of('tap')[0].args).toEqual([{ x: 540, y: 950 }]);
    expect(reached[0].swipes).toBe(2);
  });

  test('during the wait: the extra look is not counted in waited_ms', async () => {
    const screens = ({ t }) => (t >= 1000 ? [HOME, checkout(ON)] : [HOME]);
    const { reached, clock } = await exec([tap()], { screens });
    expect(reached[0]).toMatchObject({ swipes: 0, waited_ms: 1000 });
    expect(clock.now()).toBe(1500);
  });

  test('scroll_to_element makes no extra look', async () => {
    const screens = ({ swipes }) => [HOME, checkout(swipes >= 1 ? ON : BELOW)];
    const { bridge } = await exec([step('s', 'scroll_to_element', { target: 'Checkout' })], { screens });
    expect(log(bridge)).toEqual([...LOOK, 'swipe up', ...LOOK]);
    expect(bridge.of('swipe').map((c) => c.args)).toEqual([[{ direction: 'up' }]]);
    expect(bridge.of('scrollStroke')).toEqual([]);
  });
});

describe('an exact match larger than the screen', () => {
  test('taller, on screen after a swipe: fails at that look, with no second swipe', async () => {
    const bounds = [0, -100, 1080, 2100];
    const screens = ({ swipes }) => (swipes >= 1 ? [HOME, checkout(bounds)] : [HOME]);
    const { bridge, error } = await exec([tap()], { screens, run: { reach_wait_ms: 0 } });
    expect(strokes(bridge)).toHaveLength(1);
    expect(bridge.of('tap')).toEqual([]);
    expect(error).toContain('"Checkout" at [0,-100,1080,2100] is larger than the 1080x2000 screen');
  });

  test.each([
    ['taller, below', [0, 2100, 1080, 4300]],
    ['wider, above', [-10, -500, 1090, -400]],
  ])('%s: fails at once, no swipe, pointing to scroll_to_element', async (_name, bounds) => {
    const { bridge, error, clock } = await exec([tap()], { screens: [[HOME, checkout(bounds)]] });
    expect(strokes(bridge)).toEqual([]);
    expect(bridge.of('tap')).toEqual([]);
    expect(clock.now()).toBe(0);
    expect(error).toContain(`"Checkout" at [${bounds.join(',')}] is larger than the 1080x2000 screen`);
    expect(error).toContain('an explicit scroll_to_element step reaches it');
  });
});

describe('review round 1: a miss that refused exact matches opens with the reason', () => {
  test('two separate matches on screen', async () => {
    const screens = ({ swipes }) => (swipes >= 1
      ? [box('Checkout', [0, 200, 1080, 300]), checkout(ON)]
      : [HOME, checkout(BELOW)]);
    const { error } = await exec([tap()], { screens });
    expect(error).toBe('target "Checkout" cannot be acted on: "Checkout" at [0,200,1080,300] and '
      + '"Checkout" at [40,1500,1040,1600]: more than one element matches on screen; on screen: "Checkout" '
      + '(run.auto_reach: after 1 swipe up, no wait)');
  });

  test('two separate matches out of sight', async () => {
    const { error } = await exec([tap()], { screens: [[HOME, checkout(ABOVE), checkout(BELOW)]] });
    expect(error).toMatch(/^target "Checkout" cannot be acted on: "Checkout" at \[40,-600,1040,-500\] and "Checkout" at \[40,2400,1040,2500\]: more than one element matches out of sight; on screen: "Home" \(run\.auto_reach: no swipe, no wait\)$/);
  });

  test('larger than the screen', async () => {
    const { error } = await exec([tap()], { screens: [[HOME, checkout([0, 2100, 1080, 4300])]] });
    expect(error).toMatch(/^target "Checkout" cannot be acted on: "Checkout" at \[0,2100,1080,4300\] is larger than the 1080x2000 screen/);
    expect(error).toContain('; on screen: "Home" (run.auto_reach: no swipe, no wait)');
  });

  test('still moving', async () => {
    let k = 0;
    const screens = ({ swipes }) => (swipes === 0 ? [HOME, checkout(BELOW)] : [HOME, checkout([40, 1500 - 10 * k++, 1040, 1600 - 10 * (k - 1)])]);
    const { error } = await exec([tap()], { screens });
    expect(error).toMatch(/^target "Checkout" cannot be acted on: "Checkout" at \[[-0-9,]+\] was still moving after 5 more looks/);
    expect(error).toContain('(run.auto_reach: after 1 swipe up, no wait)');
  });

  test.each([
    ['bottom', [40, 1950, 1040, 2050], 'after 1 swipe up, no wait; stopped: run.scroll_max_swipes'],
    ['top', [40, -50, 1040, 50], 'after 1 swipe up, no wait; stopped: run.scroll_max_swipes'],
    ['side', [1000, 900, 1200, 1000], 'after 1 swipe up, no wait; stopped: run.scroll_max_swipes'],
  ])('review round 2: clipped at the %s edge when the scrolling ends: opens with only partly on screen', async (_edge, bounds, tried) => {
    const screens = ({ swipes }) => [HOME, checkout(swipes >= 1 ? bounds : BELOW)];
    const { bridge, error } = await exec([tap()], { screens, run: { scroll_max_swipes: 1, reach_wait_ms: 0 } });
    expect(bridge.of('tap')).toEqual([]);
    expect(error).toBe(`target "Checkout" cannot be acted on: "Checkout" at [${bounds.join(',')}] is only partly on screen; `
      + `on screen: "Home", "Checkout" (run.auto_reach: ${tried})`);
  });

  test.each([
    ['listed beside the screen', [[HOME, checkout([1200, 800, 2200, 900])]]],
    ['still listed out of sight', [({ swipes }) => [HOME, checkout([40, 2400 - swipes, 1040, 2500 - swipes])]]],
  ])('review round 2: %s keeps today\'s opening', async (_name, [screens]) => {
    const { error } = await exec([tap()], { screens, run: { reach_wait_ms: 0, scroll_max_swipes: 1 } });
    expect(error).toMatch(/^no element matches target "Checkout"/);
  });

  test.each([
    ['really missing', [[HOME]]],
    ['only partly matched', [[HOME, box('Checkout history', BELOW)]]],
  ])('%s keeps today\'s opening', async (_name, screens) => {
    const { error } = await exec([tap()], { screens, run: { reach_wait_ms: 0, scroll_max_swipes: 1 } });
    expect(error).toMatch(/^no element matches target "Checkout"/);
  });
});

describe('S25: the swipe and wait numbers reach the HTML and JUnit reports', () => {
  test('a reached entry renders with its numbers', async () => {
    const screens = ({ swipes }) => (swipes >= 1 ? [HOME, checkout(ON)] : [HOME]);
    const { result } = await exec([tap()], { screens, run: { reach_wait_ms: 2000 } });
    expect(result.status).toBe('passed');
    const said = 'reached "Checkout" after waiting 2000 ms and 1 swipe up (run.auto_reach)';
    expect(toHtml([result]).html).toContain(said.replace(/"/g, '&quot;'));
    expect(toJUnit([result]).xml).toContain(said);
  });
});

describe('#622: after a stroke the reach reads until the page stops', () => {
  // One swipe up, then the list of read k after it (1-based).
  const after = (list) => {
    let k = 0;
    return ({ swipes }) => (swipes === 0 ? [HOME, checkout(BELOW)] : list((k += 1)));
  };

  test('it reads, STOP_READ_PAUSE_MS apart (not run.poll_ms), until two reads in a row agree', async () => {
    // Reads 1 to 3 after the stroke see the page sliding; 3 and 4 agree.
    const slide = (k) => [HOME, box(`Row ${Math.min(k, 3)}`, ON), ...(k >= 3 ? [checkout(ON)] : [])];
    const { bridge, status, clock } = await exec([tap()], { screens: after(slide) });
    expect(status).toBe('passed');
    // The first look, 4 reads until stopped, 1 settle look.
    expect(bridge.of('listElements')).toHaveLength(6);
    expect(clock.now()).toBe(3 * STOP_READ_PAUSE_MS + 500);
  });

  test('a page that never stops: at most 5 extra reads, and a target on screen is still reached', async () => {
    // A clock label changes at every read.
    const animated = (k) => [HOME, box(`00:0${k % 10}`, [0, 300, 100, 340]), checkout(ON)];
    const { bridge, status, reached, clock } = await exec([tap()], { screens: after(animated) });
    expect(status).toBe('passed');
    expect(reached[0]).toMatchObject({ swipes: 1 });
    // The first look, the look after the stroke, 5 extra reads, 1 settle look.
    expect(bridge.of('listElements')).toHaveLength(8);
    expect(clock.now()).toBe(MAX_STOP_READS * STOP_READ_PAUSE_MS + 500);
    expect(bridge.of('tap')[0].args).toEqual([{ x: 540, y: 1550 }]);
  });

  test('a target that only the read at the cap lists is accepted', async () => {
    const late = (k) => [HOME, box(`00:0${k}`, [0, 300, 100, 340]), ...(k >= 6 ? [checkout(ON)] : [])];
    const { bridge, status, reached } = await exec([tap()], { screens: after(late) });
    expect(status).toBe('passed');
    expect(reached[0]).toMatchObject({ swipes: 1 });
    expect(strokes(bridge)).toHaveLength(1);
  });
});

describe('#622: a match cut at the top or bottom edge gets a short stroke', () => {
  const distances = (bridge) => bridge.of('scrollStroke').map((c) => c.args[0].distance);

  test.each([
    // Hidden 50 px plus 10% of 2000.
    ['bottom', 'up', [40, 1950, 1040, 2050], 250],
    ['top', 'down', [40, -50, 1040, 50], 250],
    // Hidden 900 px: never more than the usual 40% of the height.
    ['bottom, mostly hidden', 'up', [40, 1950, 1040, 2900], 800],
  ])('cut at the %s: swipes %s by the hidden part plus 10%%', async (_edge, direction, cut, distance) => {
    // The first stroke brings the match to the edge, the short one brings it in.
    const screens = ({ swipes }) => [HOME, checkout([BELOW, cut, ON][Math.min(swipes, 2)])];
    const { bridge, status } = await exec([tap()], { screens });
    expect(status).toBe('passed');
    expect(bridge.of('scrollStroke').map((c) => c.args)).toEqual([
      [{ direction: 'up', distance: undefined }], [{ direction, distance }],
    ]);
  });

  test('a match out of sight, or cut only at a side, gets the usual stroke', async () => {
    const screens = ({ swipes }) => [HOME, checkout([BELOW, [1000, 900, 1200, 1000], ON][Math.min(swipes, 2)])];
    const { bridge } = await exec([tap()], { screens });
    expect(distances(bridge)).toEqual([undefined, undefined]);
  });

  test('short strokes count against run.scroll_max_swipes and in the miss', async () => {
    const screens = ({ swipes }) => [HOME, checkout([BELOW, [40, 1950, 1040, 2060], [40, 1940, 1040, 2050], [40, 1930, 1040, 2040]][Math.min(swipes, 3)])];
    const { bridge, error } = await exec([tap()], { screens, run: { scroll_max_swipes: 3, reach_wait_ms: 0 } });
    expect(distances(bridge)).toEqual([undefined, 260, 250]);
    expect(error).toContain('after 3 swipes up, no wait; stopped: run.scroll_max_swipes');
  });
});
