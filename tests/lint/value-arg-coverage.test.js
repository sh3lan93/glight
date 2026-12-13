'use strict';

// A step's value can be a secret (`${env.NAME}`, #535), and the engine logs
// every call's arguments. What daemon.log masks, and which failed calls keep
// no `message` in daemon.ndjson, is decided by the action catalog's
// `valueArg` (valueArgsOf in src/device/action-catalog.js). An action whose
// `glight run` handler forwards a step's value to an engine argument that no
// `valueArg` names leaks that value in clear text, and nothing else notices.
//
// So this guard runs every catalog action's run handler (step handlers and
// precondition handlers, enumerated as tests/lint/run-action-coverage.test.js
// does) with probe values in `value`, through the real DeviceBridge over a
// recording engine call, and looks for the probe in every argument the engine
// would receive. A probe found in an argument valueArgsOf does not name fails
// the build, unless EXEMPT below says why that argument cannot carry text.
// Behavioural, not a source regex: it sees what the bridge sends, however the
// handler got the value there.

const { ACTION_CATALOG, valueArgsOf } = require('../../src/device/action-catalog');
const { DeviceBridge } = require('../../src/device/bridge');
const { ACTION_HANDLERS } = require('../../src/run/actions');
const { PRECONDITION_HANDLERS } = require('../../src/run/actions/preconditions');
const { makeRunCtx } = require('../helpers/run-ctx');

// Free text, and a number (long_press reads a numeric value).
const TEXT_PROBE = 'zq-value-probe-7c1e';
const NUMBER_PROBE = 48271;

// Arguments a step's value reaches that need no masking, with the value that
// reaches them: the guard checks each exemption still holds (the value does
// reach that argument), so a stale one fails too.
const EXEMPT = [
  {
    action: 'swipe', tool: 'mobile_swipe_on_screen', arg: 'direction', probe: 'left',
    reason: 'directionOf (src/run/actions/gestures.js) refuses anything outside up/down/left/right before the call',
  },
  {
    action: 'scroll_to_element', tool: 'mobile_swipe_on_screen', arg: 'direction', probe: 'left',
    reason: 'the swipe direction goes through the same directionOf closed set',
  },
  {
    action: 'long_press', tool: 'mobile_long_press_on_screen_at_coordinates', arg: 'duration', probe: NUMBER_PROBE,
    reason: 'only a finite positive Number(value) is sent, as the press duration in ms',
  },
];
const exemptionFor = (action, tool, arg) => EXEMPT.find((e) => e.action === action && e.tool === tool && e.arg === arg);

// Each handler runs once on a screen showing its target and once on an empty
// one, so a value forwarded only on a miss (scroll_to_element swipes between
// looks) is seen too.
const SCREENS = [
  JSON.stringify([{ type: 'Button', text: 'Login', label: 'Login', rect: { x: 10, y: 10, width: 100, height: 50 } }]),
  '[]',
];

// The engine's answer to each read the handlers make; every other call is a
// write and answers with plain text.
const answers = (screen) => ({
  mobile_list_available_devices: () => [{ id: 'emulator-5554', name: 'Pixel', platform: 'android', state: 'online' }],
  mobile_list_elements_on_screen: () => screen,
  mobile_get_screen_size: () => 'Screen size is 1080x2400 pixels',
  mobile_get_foreground_app: () => 'Foreground app: Example (com.example.app)',
  mobile_get_orientation: () => 'portrait',
});

function recordingBridge(screen) {
  const calls = [];
  const known = answers(screen);
  const call = async (tool, args) => {
    calls.push({ tool, args });
    return Object.hasOwn(known, tool) ? known[tool]() : 'ok';
  };
  return { bridge: new DeviceBridge({ call, device: 'emulator-5554' }), calls };
}

// Every argument path of `args` whose value holds `probe`: [{ arg, path }].
// `arg` is the top-level argument name, the one valueArg names.
function argsHolding(args, probe) {
  const hits = [];
  const walk = (v, arg, at) => {
    if (typeof v === 'string' ? v.toLowerCase().includes(String(probe).toLowerCase()) : v === probe) {
      hits.push({ arg, path: at });
    } else if (v && typeof v === 'object') {
      for (const [k, inner] of Object.entries(v)) walk(inner, arg, `${at}.${k}`);
    }
  };
  for (const [k, v] of Object.entries(args || {})) walk(v, k, k);
  return hits;
}

// The handlers under test: [kind, action, handler], step then precondition.
const HANDLERS = [
  ...Object.entries(ACTION_HANDLERS).map(([action, h]) => ['step', action, h]),
  ...Object.entries(PRECONDITION_HANDLERS).map(([action, h]) => ['precondition', action, h]),
];

// Run one handler on `value`; the calls the engine received. A handler that
// throws (no target, a needs-agent action, a refused value) still counts the
// calls it made before throwing.
async function engineCallsFor(kind, action, handler, value) {
  const all = [];
  for (const screen of SCREENS) {
    const { bridge, calls } = recordingBridge(screen);
    const step = kind === 'step'
      ? { id: 's1', action, target: 'Login', capture_to: 'v', value }
      : { id: 'precondition_1', action, value };
    const ctx = makeRunCtx(bridge, { declaredVariables: { v: { type: 'string' } } });
    await handler(step, ctx).catch(() => {});
    all.push(...calls);
  }
  return all;
}

// Every engine argument a probe reached, per handler and probe.
async function reached(kind, action, handler, probe) {
  const out = [];
  for (const { tool, args } of await engineCallsFor(kind, action, handler, probe)) {
    for (const hit of argsHolding(args, probe)) out.push({ tool, ...hit });
  }
  return out;
}

describe('a value-forwarding action declares valueArg (#535)', () => {
  test('the handlers under test are catalog actions, and there are some', () => {
    expect(HANDLERS.length).toBeGreaterThan(0);
    for (const [, action] of HANDLERS) expect(ACTION_CATALOG).toHaveProperty(action);
  });

  test.each(HANDLERS)('%s %s: a step value reaches the engine only through a valueArg', async (kind, action, handler) => {
    const leaks = new Set();
    for (const probe of [TEXT_PROBE, NUMBER_PROBE]) {
      for (const hit of await reached(kind, action, handler, probe)) {
        if (valueArgsOf(hit.tool).includes(hit.arg) || exemptionFor(action, hit.tool, hit.arg)) continue;
        leaks.add(`${hit.tool} argument "${hit.path}" received the step value ${JSON.stringify(probe)}`);
      }
    }
    expect({
      action,
      leaks: [...leaks],
      fix: leaks.size > 0
        ? `declare valueArg on ACTION_CATALOG.${action} (src/device/action-catalog.js), or add an EXEMPT entry with its reason`
        : null,
    }).toEqual({ action, leaks: [], fix: null });
  });

  // The positive control: the recorder does see a step value arrive. Without
  // it a bridge that recorded nothing would pass every case above.
  test.each(
    HANDLERS.filter(([, action]) => ACTION_CATALOG[action].valueArg)
  )('%s %s: its valueArg receives the step value', async (kind, action, handler) => {
    const def = ACTION_CATALOG[action];
    const hits = await reached(kind, action, handler, TEXT_PROBE);
    expect(hits.map((h) => h.arg)).toContain(def.valueArg);
  });

  test.each(EXEMPT)('exemption $action $arg still applies: $reason', async ({ action, tool, arg, probe }) => {
    const found = HANDLERS.filter(([, a]) => a === action);
    expect(found.length).toBeGreaterThan(0);
    for (const [kind, , handler] of found) {
      const hits = await reached(kind, action, handler, probe);
      expect(hits).toContainEqual(expect.objectContaining({ tool, arg }));
    }
  });
});
