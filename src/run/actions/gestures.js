'use strict';

const { FatalStepError } = require('../fatal');
const { resolveTarget } = require('../resolve');

const DIRECTIONS = ['up', 'down', 'left', 'right'];

// Resolve a scenario target (or target_pattern) against the current screen
// with the CLI's own matcher (ctx.evaluator). Only elements whose bounds
// intersect the screen are candidates (#421): the size is read on every look,
// never cached, since a rotation changes it. When the first-match rule had a
// choice to make, it says so through ctx.observe, which runStep records on
// the step, and records it as a `first_of_many` adjustment through ctx.adjust
// (#617), in the same words.
//
// It is a read (readScreen) and a resolve over that read (resolveRead), so
// the reach (#619) can resolve the list its first look read without reading
// the screen a second time. resolveOnScreen is the two in turn.

// An invalid target_pattern cannot be fixed by retrying.
function checkPattern(pattern) {
  if (typeof pattern === 'string' && pattern !== '') {
    try {
      new RegExp(pattern);
    } catch (err) {
      throw new FatalStepError(`invalid target_pattern ${JSON.stringify(pattern)}: ${err.message}`);
    }
  }
}

// One look at the screen: the element list, then the screen size.
async function readScreen({ bridge }) {
  const elements = await bridge.listElements();
  const screenSize = await bridge.getScreenSize();
  return { elements, screenSize };
}

// Resolve a target over a read; no device call.
function resolveRead({ elements, screenSize }, target, { evaluator, observe, adjust }, pattern) {
  checkPattern(pattern);
  const r = resolveTarget(elements, target, evaluator, { pattern, screenSize });
  if (r.matches.length > 1) {
    const what = typeof target === 'string' && target.trim() !== '' ? JSON.stringify(target) : `pattern /${pattern}/`;
    const message = `target ${what} matched ${r.matches.length} elements; used the first`;
    observe(message);
    adjust('first_of_many', message);
  }
  return r;
}

async function resolveOnScreen(target, ctx, pattern) {
  // Checked before the read, so a bad pattern costs no device call.
  checkPattern(pattern);
  return resolveRead(await readScreen(ctx), target, ctx, pattern);
}

const resolveStep = (step, ctx) => resolveOnScreen(step.target, ctx, step.target_pattern);

// The element a tap, long press or double tap acts on: resolveStep's, or,
// with run.auto_reach on, one the reach waited for or scrolled to (#619).
// Required when called: src/run/reach.js requires this module and the scroll
// loop (which requires this module too), so a top-level require would close
// a cycle.
const resolveOrReach = (step, ctx) => require('../reach').resolveOrReach(step, ctx);

function requireValue(step) {
  if (step.value === undefined || step.value === null || String(step.value).trim() === '') {
    throw new FatalStepError(`${step.action} step has no value`);
  }
  return String(step.value);
}

function directionOf(step, fallback) {
  const raw = step.value === undefined || step.value === null ? fallback : step.value;
  const direction = typeof raw === 'string' ? raw.toLowerCase() : raw;
  if (!DIRECTIONS.includes(direction)) {
    throw new FatalStepError(`${step.action} step needs a direction (${DIRECTIONS.join(' | ')}), got ${JSON.stringify(step.value)}`);
  }
  return direction;
}

async function tap(step, ctx) {
  const { center } = await resolveOrReach(step, ctx);
  await ctx.bridge.tap({ x: center[0], y: center[1] });
}

async function type(step, { bridge }) {
  if (step.value === undefined || step.value === null) throw new FatalStepError('type step has no value');
  await bridge.type(String(step.value));
}

// A numeric `value` is the press duration in ms; anything else leaves
// DeviceBridge's DEFAULT_LONG_PRESS_MS (#324).
async function longPress(step, ctx) {
  const { center } = await resolveOrReach(step, ctx);
  const args = { x: center[0], y: center[1] };
  const ms = Number(step.value);
  if (step.value !== undefined && step.value !== null && step.value !== '' && Number.isFinite(ms) && ms > 0) {
    args.duration = ms;
  }
  await ctx.bridge.longPress(args);
}

async function doubleTap(step, ctx) {
  const { center } = await resolveOrReach(step, ctx);
  await ctx.bridge.doubleTap({ x: center[0], y: center[1] });
}

async function swipe(step, { bridge }) {
  await bridge.swipe({ direction: directionOf(step) });
}

async function pressButton(step, { bridge }) {
  await bridge.pressButton(requireValue(step).toUpperCase());
}

async function openUrl(step, { bridge }) {
  await bridge.openUrl(requireValue(step));
}

module.exports = {
  checkPattern, resolveOnScreen, readScreen, resolveRead, resolveStep, directionOf, DIRECTIONS,
  tap, type, longPress, doubleTap, swipe, pressButton, openUrl,
};
