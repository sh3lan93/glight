'use strict';

// Single source of truth binding every scenario-schema action to HOW it is
// executed. Three things must agree and never drift: the schema's action
// enums (`step.action` + `preconditions.device_actions`), the `glight` verb
// surface (cli.js + DeviceBridge), and the execute guide's mapping table.
// `tests/lint/action-coverage.test.js` derives its assertions from this map,
// so an action that loses (or never had) a faithful execution path fails the
// build instead of silently degrading at replay time.
//
// `resolution` declares the execution contract for each action:
//   'verb'        — a dedicated one-shot `glight` verb backed by a DeviceBridge
//                   method that calls one or more mobile-mcp primitives
//                   (`primitive` for one, `primitives` for an ordered sequence;
//                   read either through primitivesOf).
//   'semantic'    — invoked via `glight press <action>`; resolved to per-platform
//                   mechanics by src/device/semantic-press (see ACTION_METHOD).
//   'composed'    — no dedicated verb; the agent composes it from existing verbs
//                   (e.g. poll `glight elements`, repeat `glight swipe`), or
//                   `glight run` composes it in-process from the same bridge
//                   calls (src/run/actions/). The execute guide documents the
//                   agent's composition.
//   'unsupported' — no `glight` verb reaches it: the engine has no primitive, or
//                   (clear_app_data, since 1.0.15) glight has not wired it. Not
//                   mechanically executable; the guide must NOT promise a verb,
//                   and the agent reports it honestly / handles it manually.
//
// For 'verb' entries, `args` documents the mobile-mcp argument keys the bridge
// method must pass — deliberately explicit because the keys are inconsistent
// across the engine (launch=packageName, uninstall=packageName, install=path).
//
// `valueArg` (#535) names the one argument in `args` that `glight run` fills
// from the step's `value` as free text, so a substituted `${env.NAME}` (a
// secret) can reach the engine through it. valueArgsByTool derives, per
// primitive, the arguments the engine log filter masks
// (src/device/engine-log-filter.js) and whose failed call records no message
// (src/device/device-call.js). An action whose value is checked against a
// closed set before the call (swipe's direction) or that is filled from a
// scenario field rather than a step's value (launch/uninstall: app_package,
// target_package) has none.
//
// `requiresTarget` (every step-enum action; precondition-only actions omit it)
// says whether the step locates an element, so needs a `target` or
// `target_pattern`. `waitAction: true` marks the actions the schema's
// `wait_config` configures. targetActions()/waitActions() derive both sets.
//
// `reaches: true` (#619) marks the actions whose target `glight run` waits
// for and scrolls to when `run.auto_reach` is on: the ones that act on, or
// wait for, one element. reachActions() derives the set; the reach's gate
// (src/run/reach.js) and its tests read it, never a list of their own.
//
// `stepFlags` records a scenario step field that changes how the verb runs:
// `{ field, value, flag }` means "when step[field] === value, pass flag". This
// is the one place the mapping lives; the E2E harness derives the flags via
// stepFlagsFor and tests/lint/action-coverage.test.js checks the field, the
// verb's option and both execute guides against it.
//
// `warnWhenUnset` on a stepFlags entry names the advisory finding code for a
// step that leaves `field` unset: the field's schema default selects the
// no-flag behaviour, so an unset field is ambiguous about the author's intent.
// implicitStepFlags derives those entries; src/scenario/replayability.js turns
// them into findings and owns the wording and severity for each code.

const { ownValue } = require('../util/own-key');

const ACTION_CATALOG = {
  // --- direct verbs (engine-backed) --------------------------------------
  tap: {
    requiresTarget: true, reaches: true,
    resolution: 'verb', verb: 'tap', bridge: 'tap',
    primitive: 'mobile_click_on_screen_at_coordinates', args: ['x', 'y'],
  },
  long_press: {
    requiresTarget: true, reaches: true,
    resolution: 'verb', verb: 'long-press', bridge: 'longPress',
    primitive: 'mobile_long_press_on_screen_at_coordinates', args: ['x', 'y', 'duration?'],
  },
  double_tap: {
    requiresTarget: true, reaches: true,
    resolution: 'verb', verb: 'double-tap', bridge: 'doubleTap',
    primitive: 'mobile_double_tap_on_screen', args: ['x', 'y'],
  },
  type: {
    requiresTarget: false,
    resolution: 'verb', verb: 'type', bridge: 'type',
    primitive: 'mobile_type_keys', args: ['text', 'submit'], valueArg: 'text',
  },
  swipe: {
    requiresTarget: false,
    resolution: 'verb', verb: 'swipe', bridge: 'swipe',
    primitive: 'mobile_swipe_on_screen', args: ['direction'],
  },
  press_button: {
    requiresTarget: false,
    resolution: 'verb', verb: 'press', bridge: 'pressButton',
    primitive: 'mobile_press_button', args: ['button'], valueArg: 'button',
  },
  launch_app: {
    // Cold start (#255): restartApp terminates, then launches.
    requiresTarget: false,
    resolution: 'verb', verb: 'launch', bridge: 'restartApp',
    primitives: ['mobile_terminate_app', 'mobile_launch_app'], args: ['packageName'],
    // `cold: false` opts out of the restart (#255).
    stepFlags: [{ field: 'cold', value: false, flag: '--resume', warnWhenUnset: 'launch_cold_implicit' }],
  },
  install_app: {
    resolution: 'verb', verb: 'install', bridge: 'installApp',
    primitive: 'mobile_install_app', args: ['path'], valueArg: 'path',
  },
  uninstall_app: {
    resolution: 'verb', verb: 'uninstall', bridge: 'uninstallApp',
    primitive: 'mobile_uninstall_app', args: ['packageName'],
  },
  open_url: {
    requiresTarget: false,
    resolution: 'verb', verb: 'open-url', bridge: 'openUrl',
    primitive: 'mobile_open_url', args: ['url'], valueArg: 'url',
  },
  set_orientation: {
    resolution: 'verb', verb: 'orientation', bridge: 'setOrientation',
    primitive: 'mobile_set_orientation', args: ['orientation'], valueArg: 'orientation',
  },

  // --- semantic (glight press <action>, platform-resolved) ----------------
  press_back: { requiresTarget: false, resolution: 'semantic', verb: 'press' },
  dismiss_keyboard: { requiresTarget: false, resolution: 'semantic', verb: 'press' },
  grant_permission: { requiresTarget: false, resolution: 'semantic', verb: 'press' },
  deny_permission: { requiresTarget: false, resolution: 'semantic', verb: 'press' },
  clear_text: { requiresTarget: false, resolution: 'semantic', verb: 'press' },

  // --- composed (agent builds from existing verbs; no dedicated verb) -----
  scroll_to_element: { requiresTarget: true, resolution: 'composed' },
  wait_for_element: { requiresTarget: true, waitAction: true, reaches: true, resolution: 'composed' },
  wait_for_element_gone: { requiresTarget: true, waitAction: true, resolution: 'composed' },
  wait_for_loading_complete: { requiresTarget: false, waitAction: true, resolution: 'composed' },
  capture_value: { requiresTarget: true, reaches: true, resolution: 'composed' },
  // A call to a subscenario (#446, schema 2.2), expanded at load time into
  // the call step's sub_steps: `glight run` composes it in-process by running
  // them (src/run/actions/call.js, #447); the agent runs them with the
  // ordinary verbs.
  run_scenario: { requiresTarget: false, resolution: 'composed' },

  // --- unsupported (no mobile-mcp 1.0.5 primitive) -----------------------
  clear_app_data: { requiresTarget: false, resolution: 'unsupported' },
  enable_wifi: { resolution: 'unsupported' },
  disable_wifi: { resolution: 'unsupported' },
};

// Steps that locate an element on screen (tap, waits, scroll, capture) need a
// `target` or `target_pattern`; the scenario referential checks read this set.
function targetActions() {
  return Object.keys(ACTION_CATALOG).filter((a) => ACTION_CATALOG[a].requiresTarget === true);
}

// Steps the schema's `wait_config` configures.
function waitActions() {
  return Object.keys(ACTION_CATALOG).filter((a) => ACTION_CATALOG[a].waitAction === true);
}

// Steps whose target glight run reaches when run.auto_reach is on (#619). A
// new Set on each call, so no caller can change what the catalog says.
function reachActions() {
  return new Set(Object.keys(ACTION_CATALOG).filter((a) => ACTION_CATALOG[a].reaches === true));
}

const RESOLUTIONS = ['verb', 'semantic', 'composed', 'unsupported'];

function actionsByResolution(resolution) {
  return Object.keys(ACTION_CATALOG).filter((a) => ACTION_CATALOG[a].resolution === resolution);
}

// The mobile-mcp primitives a 'verb' entry's bridge method calls, in order.
function primitivesOf(def) {
  if (!def) return [];
  if (Array.isArray(def.primitives)) return def.primitives.slice();
  return def.primitive ? [def.primitive] : [];
}

// Every primitive a step's value text can reach, mapped to the argument names
// that carry it: { tool: [arg, …] }, frozen, from the entries' `valueArg`.
function valueArgsByTool() {
  const out = {};
  for (const def of Object.values(ACTION_CATALOG)) {
    if (!def.valueArg) continue;
    for (const tool of primitivesOf(def)) {
      const names = out[tool] || (out[tool] = []);
      if (!names.includes(def.valueArg)) names.push(def.valueArg);
    }
  }
  for (const tool of Object.keys(out)) Object.freeze(out[tool]);
  return Object.freeze(out);
}

// The one lookup over that map (#535). The engine log filter
// (engine-log-filter.js) masks these arguments and their echoes, and a failed
// call to a tool that carries a value records no message (device-call.js).
const VALUE_ARGS = valueArgsByTool();

// The value-carrying argument names of `tool`; [] for any other tool.
function valueArgsOf(tool) {
  return ownValue(VALUE_ARGS, tool, []);
}

// Whether a step's value text can reach the engine through `tool`'s arguments.
function carriesValue(tool) {
  return valueArgsOf(tool).length > 0;
}

// The verb flags a scenario step's fields select for `action`, derived from
// the entry's `stepFlags`. [] when the action has none or is unknown.
function stepFlagsFor(action, step) {
  const def = ownValue(ACTION_CATALOG, action, null);
  if (!def || !Array.isArray(def.stepFlags) || !step || typeof step !== 'object') return [];
  return def.stepFlags.filter((sf) => step[sf.field] === sf.value).map((sf) => sf.flag);
}

// The stepFlags entries carrying a `warnWhenUnset` marker whose field the step
// leaves unset (not an own property). [] for an unknown action or a non-object
// step.
function implicitStepFlags(action, step) {
  const def = ownValue(ACTION_CATALOG, action);
  if (!def || !Array.isArray(def.stepFlags) || !step || typeof step !== 'object') return [];
  return def.stepFlags.filter((sf) => sf.warnWhenUnset
    && !Object.hasOwn(step, sf.field));
}

module.exports = {
  ACTION_CATALOG, RESOLUTIONS, actionsByResolution, primitivesOf, valueArgsByTool, VALUE_ARGS, valueArgsOf, carriesValue,
  stepFlagsFor, implicitStepFlags,
  targetActions, waitActions, reachActions,
};
