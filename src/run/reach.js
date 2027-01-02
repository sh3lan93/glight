'use strict';

const { poll } = require('../util/poll');
const { reachActions } = require('../device/action-catalog');
const { tapPoint } = require('../device/tap-point');
const { describeTarget, perceivable, seenText, TargetNotFoundError } = require('./resolve');
const { checkPattern, readScreen, resolveRead } = require('./actions/gestures');
const { swipeUntil } = require('./actions/scroll');

// The reach of `glight run` (#619, parent #615 Part 1): with `run.auto_reach`
// on, a step that acts on one element and does not find it on screen waits
// for it, then scrolls to it, and acts on it only when it is the same
// element the scenario names. The run may change how it reaches an element,
// never which element it acts on.
//
// - The first look is today's (readScreen + resolveRead: the partial match,
//   first of many), so a target already on screen behaves exactly as with
//   the setting off. Only a miss on a step the reach applies to starts it,
//   and the reach reuses the list that look read.
// - Every later look uses the strict rule (classify): a whole match, whose
//   trimmed text or label equals the trimmed target ignoring case, and
//   nothing looser; one element (a match whose bounds contain every other
//   whole match's is one element, as iOS lists a button and its text),
//   fully on screen. Two separate elements, or one larger than the screen,
//   fail at once: no swipe can make them one element fully on screen.
// - When nothing is listed above or below the screen, it waits (the util
//   poll, at run.poll_ms), then swipes; the swipes are THE scroll loop
//   (swipeUntil), with its "the list did not change" stop.
// - Its swipe is DeviceBridge#scrollStroke, a short stroke the page does not
//   fling from, so no stroke carries a target past the screen (#622). A whole
//   match cut at the top or bottom edge gets a shorter one: the hidden part
//   plus 10% of the screen height.
// - After each stroke the reach reads until the page stops: two reads in a
//   row, STOP_READ_PAUSE_MS apart, list the same elements, with at most
//   MAX_STOP_READS extra reads. On a page that never stops (an animation) the
//   last read decides like any other, so a reachable target is not missed.
// - An element accepted after a swipe or during the wait is acted on only
//   when two looks in a row accept it at the same bounds (settle): a page
//   keeps sliding after a swipe.
// - A success is recorded as a `reached` adjustment with its swipes and
//   wait; a miss throws a ReachMissError that says what was tried and why it
//   stopped. A device error propagates as it was thrown.

// How many extra looks settle makes before it calls the element moving.
const MAX_SETTLE_LOOKS = 5;
// How many extra reads after a stroke wait for the page to stop, and the
// pause between two of them. The pause is short and fixed, not run.poll_ms:
// a read itself takes about 0.6 s on the Android emulator and 0.9-1 s on the
// iPhone simulator, so two reads a pause apart are 0.8-1.3 s apart, and in
// every measured slide the page still moved at least 1 pt in that time until
// it had stopped (#622). A stroke then costs little more than its reads, and
// a page that never stops costs at most MAX_STOP_READS more reads per stroke.
const MAX_STOP_READS = 5;
const STOP_READ_PAUSE_MS = 250;

class ReachMissError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ReachMissError';
  }
}

const REACH_ACTIONS = reachActions();

// Whether the scenario lets this step fail: a missing element is then only a
// missed chance, for the step and, for a call, for every step inside it.
const letsFail = (step) => step.optional === true || step.on_failure === 'skip';

// Whether this step is one the reach ever applies to, whatever the run's
// setting and attempt: `blocked` is true inside a call the scenario lets fail.
function reachCanApply(step, blocked = false) {
  return REACH_ACTIONS.has(step.action) && !letsFail(step) && !blocked;
}

// Whether the reach may run for this step, on this attempt.
function reachApplies(step, ctx) {
  return Boolean(ctx.settings && ctx.settings.autoReach) &&
    reachCanApply(step, ctx.reachBlocked) &&
    ctx.finalAttempt === true;
}

// The reach's wait: the step's own wait_config.timeout_ms when it is a number
// (0 included: only an absent or null value falls through), else
// run.reach_wait_ms, never more than the --timeout-ms cap.
function reachWaitFor(step, settings) {
  const own = step.wait_config ? step.wait_config.timeout_ms : undefined;
  const wait = typeof own === 'number' && Number.isFinite(own) && own >= 0 ? own : settings.reachWaitMs;
  return settings.timeoutCapMs ? Math.min(wait, settings.timeoutCapMs) : wait;
}

// --- The strict look over one read -------------------------------------------

// What onScreenMatches narrows by: the target and the pattern, each only
// when given, as resolveTarget passes them.
function targetOf(step) {
  const hasTarget = typeof step.target === 'string' && step.target.trim() !== '';
  const hasPattern = typeof step.target_pattern === 'string' && step.target_pattern !== '';
  return { target: hasTarget ? step.target : undefined, pattern: hasPattern ? step.target_pattern : undefined };
}

function boundsOf(e, evaluator) {
  return evaluator.finiteBounds(e);
}

// Whether a's bounds contain b's, edges included.
function contains(a, b, evaluator) {
  const A = boundsOf(a, evaluator);
  const B = boundsOf(b, evaluator);
  return Boolean(A && B) && A[0] <= B[0] && A[1] <= B[1] && A[2] >= B[2] && A[3] >= B[3];
}

// One element, or null for separate ones: the matches are one element when
// one match's bounds contain every other's. `element` is the one listed
// first (the one acted on), `outer` the container (the one that must be
// fully on screen).
function oneElement(list, evaluator) {
  if (list.length === 1) return { element: list[0], outer: list[0] };
  const outer = list.find((c) => list.every((m) => m === c || contains(c, m, evaluator)));
  return outer ? { element: list[0], outer } : null;
}

const name = (e, evaluator) => JSON.stringify(evaluator.textOf(e));
const at = (e, evaluator) => {
  const b = boundsOf(e, evaluator);
  return `${name(e, evaluator)} at [${b ? b.join(',') : 'no bounds'}]`;
};

function largerThanScreen(e, size, evaluator) {
  const b = boundsOf(e, evaluator);
  return Boolean(b) && (b[3] - b[1] > size.height || b[2] - b[0] > size.width);
}

// Classify one read against the step's target under the strict rule.
// Returns one of
//   { kind: 'accept', element, outer }
//   { kind: 'fail', refused, why }      no swipe or wait can help
//   { kind: 'miss', direction, refused, beside, clipped? }
// where `direction` is the swipe that brings a listed match closer (null
// when nothing is listed above or below the screen), `refused` the matches
// named in a miss, `beside` whether a whole match is listed only beside
// the screen, and `clipped` the one exact match that is on screen but only
// partly (clipped at any edge), when there is one.
function classify({ elements, screenSize }, step, evaluator) {
  const { target } = targetOf(step);
  const { shown, offScreen } = evaluator.onScreenMatches(elements, screenSize, targetOf(step));
  const want = target === undefined ? null : target.trim().toLowerCase();
  const isWhole = (e) => want === null ||
    [e && e.text, e && e.accessibility_label].some((s) => typeof s === 'string' && s.trim().toLowerCase() === want);

  const refused = [...shown, ...offScreen].filter((e) => !isWhole(e))
    .map((e) => `${name(e, evaluator)}: not the whole text or label`);
  const wholeShown = shown.filter(isWhole);
  const { width, height } = screenSize;

  const single = (list, where) => {
    const one = oneElement(list, evaluator);
    if (!one) {
      return {
        kind: 'fail', refused,
        why: `${list.map((e) => at(e, evaluator)).join(' and ')}: more than one element ${where}`,
      };
    }
    if (largerThanScreen(one.outer, screenSize, evaluator)) {
      return {
        kind: 'fail', refused,
        why: `${at(one.outer, evaluator)} is larger than the ${width}x${height} screen, so it can never be fully on screen; an explicit scroll_to_element step reaches it`,
      };
    }
    return one;
  };

  if (wholeShown.length > 0) {
    const one = single(wholeShown, 'matches on screen');
    if (one.kind === 'fail') return one;
    if (evaluator.fullyOnScreen(one.outer, screenSize)) return { kind: 'accept', ...one };
    const b = boundsOf(one.outer, evaluator);
    // Clipped at the bottom: scroll the page down (swipe up); at the top:
    // swipe down. Clipped only at a side, no vertical swipe helps.
    let direction = null;
    if (b && b[3] > height) direction = 'up';
    else if (b && b[1] < 0) direction = 'down';
    return { kind: 'miss', direction, refused, beside: false, clipped: one.outer };
  }

  const wholeOff = offScreen.filter(isWhole);
  const beside = (e) => {
    const b = boundsOf(e, evaluator);
    return Boolean(b) && (b[2] <= 0 || b[0] >= width);
  };
  const outOfSight = wholeOff.filter((e) => !beside(e));
  if (outOfSight.length > 0) {
    const one = single(outOfSight, 'matches out of sight');
    if (one.kind === 'fail') return one;
    const b = boundsOf(one.outer, evaluator);
    return { kind: 'miss', direction: b[3] <= 0 ? 'down' : 'up', refused, beside: false };
  }
  return { kind: 'miss', direction: null, refused, beside: wholeOff.length > 0 };
}

// --- Messages -----------------------------------------------------------------

function swipesText(directions) {
  if (directions.length === 0) return '';
  const counts = new Map();
  for (const d of directions) counts.set(d, (counts.get(d) || 0) + 1);
  return [...counts].map(([d, n], i) => (i === 0 ? `${n} swipe${n === 1 ? '' : 's'} ${d}` : `${n} ${d}`)).join(', ');
}

function reachedMessage(step, swipes, waited) {
  const parts = [];
  if (waited > 0) parts.push(`waiting ${waited} ms`);
  if (swipes.length > 0) parts.push(swipesText(swipes));
  const how = parts.length ? ` after ${parts.join(' and ')}` : '';
  return `reached ${describeTarget(step.target, step.target_pattern)}${how} (run.auto_reach)`;
}

// Why swipeUntil stopped the loop: 'max' or 'unchanged'.
const stoppedBy = (stopped) => (stopped === 'max' ? 'run.scroll_max_swipes' : 'the screen stopped changing');

// A miss. When the strict rule refused exact matches (several, one larger
// than the screen, one still moving, or one only partly on screen when the
// scrolling ended), the message opens with that reason
// (the user's decisions, #619 review rounds 1 and 2): "no element matches" would
// contradict its own on-screen list, and a repairing agent reads the head
// first. Otherwise (the target really missing, only partly matched by its
// text, listed beside the screen, or still listed out of sight) it
// opens with today's "no element matches target ...; on screen: ...". Both
// then name the matches the strict rule refused and end with what the
// reach tried, and why the scrolling stopped unless a fail ended it.
function missMessage(step, read, verdict, { directions, waited, stopped }, evaluator) {
  const described = describeTarget(step.target, step.target_pattern);
  const { offScreen } = evaluator.onScreenMatches(read.elements, read.screenSize, targetOf(step));
  const seen = perceivable(evaluator.onScreenMatches(read.elements, read.screenSize).shown);
  const refused = verdict.refused.length ? `; refused ${verdict.refused.join('; refused ')}` : '';
  const beside = verdict.kind === 'miss' && verdict.beside ? '; a match is listed beside the screen, and the run never swipes sideways' : '';
  const tried = [
    directions.length ? `after ${swipesText(directions)}` : 'no swipe',
    waited > 0 ? `waited ${waited} ms` : 'no wait',
  ].join(', ');
  const head = (why) => `target ${described} cannot be acted on: ${why}; on screen: ${seenText(seen)}${refused}${beside}`;
  if (verdict.kind === 'fail') return `${head(verdict.why)} (run.auto_reach: ${tried})`;
  // An exact match only partly on screen when the scrolling ended opens with
  // that too (the user's decision, #619 review round 2), with why the
  // scrolling stopped.
  if (verdict.clipped) {
    return `${head(`${at(verdict.clipped, evaluator)} is only partly on screen`)} (run.auto_reach: ${tried}; stopped: ${stoppedBy(stopped)})`;
  }
  const base = new TargetNotFoundError(described, seen, evaluator.offScreenNote(offScreen.length)).message;
  return `${base}${refused}${beside} (run.auto_reach: ${tried}; stopped: ${stoppedBy(stopped)})`;
}

// --- The reach ----------------------------------------------------------------

// The read that follows a stroke: the later of two in a row,
// STOP_READ_PAUSE_MS apart, that list the same elements, or the last one when
// MAX_STOP_READS extra reads never agreed.
async function readStopped(ctx) {
  let read = await readScreen(ctx);
  for (let i = 0; i < MAX_STOP_READS; i++) {
    await ctx.clock.sleep(STOP_READ_PAUSE_MS);
    const next = await readScreen(ctx);
    const stopped = JSON.stringify(read.elements) === JSON.stringify(next.elements);
    read = next;
    if (stopped) break;
  }
  return read;
}

// The stroke length for a match cut at the top or bottom edge: its hidden part
// plus 10% of the screen height, never more than the usual 40% stroke. Where
// the engine clips the bounds itself, the hidden part reads as 0.
function clippedStroke(element, direction, { height }, evaluator) {
  const b = boundsOf(element, evaluator);
  const hidden = Math.max(0, direction === 'up' ? b[3] - height : -b[1]);
  return Math.min(Math.floor(hidden) + Math.floor(height * 0.1), Math.floor(height * 0.4));
}

const sameBounds = (a, b, evaluator) =>
  JSON.stringify(boundsOf(a.element, evaluator)) === JSON.stringify(boundsOf(b.element, evaluator)) &&
  JSON.stringify(boundsOf(a.outer, evaluator)) === JSON.stringify(boundsOf(b.outer, evaluator));

// Look again, run.poll_ms apart, until two looks in a row accept the element
// at the same bounds. Returns the look that decided: an acceptance (act at
// its bounds), a fail (two elements now, or still moving), or a miss (no
// longer accepted: the loop goes on).
async function settle(step, ctx, accepted, acceptedRead) {
  let prev = accepted;
  let read = acceptedRead;
  for (let i = 0; i < MAX_SETTLE_LOOKS; i++) {
    await ctx.clock.sleep(ctx.settings.pollMs);
    read = await readScreen(ctx);
    const verdict = classify(read, step, ctx.evaluator);
    if (verdict.kind !== 'accept' || sameBounds(verdict, prev, ctx.evaluator)) return { verdict, read };
    prev = verdict;
  }
  return {
    verdict: {
      kind: 'fail', refused: [],
      why: `${at(prev.element, ctx.evaluator)} was still moving after ${MAX_SETTLE_LOOKS} more looks, so nothing was acted on`,
    },
    read,
  };
}

// Reach the target from `firstRead`, the look that missed it. `startedAt`
// is when the reach's time began (wait_for_element's poll start), and
// `wait: false` skips the wait (wait_for_element already spent its budget).
// Returns { element, center } to act on, or throws ReachMissError.
async function reachFrom(step, ctx, firstRead, { startedAt = ctx.clock.now(), wait = true } = {}) {
  const { evaluator, clock, settings } = ctx;
  let lastRead = firstRead;

  // The wait: only while nothing is listed above or below the screen. An
  // acceptance, a listed match or a fail ends it at once.
  let pending = true;
  const { verdict: afterWait, read: waitRead } = await poll(wait ? reachWaitFor(step, settings) : 0, async () => {
    const read = pending ? firstRead : await readScreen(ctx);
    pending = false;
    const verdict = classify(read, step, evaluator);
    return { done: verdict.kind !== 'miss' || verdict.direction !== null, verdict, read };
  }, clock, settings.pollMs);
  const waited = Math.max(0, Math.round(clock.now() - startedAt));

  // THE scroll loop. Its first look is the wait's last; every later one
  // reads after a swipe. An acceptance settles before it is done; the
  // elements handed back are each look's last read, so the unchanged-list
  // stop compares what the screen showed last.
  let first = true;
  const look = async ({ directions }) => {
    let verdict;
    let read;
    if (first) {
      first = false;
      verdict = afterWait;
      read = waitRead;
    } else {
      read = await readStopped(ctx);
      verdict = classify(read, step, evaluator);
    }
    if (verdict.kind === 'accept') {
      ({ verdict, read } = await settle(step, ctx, verdict, read));
    }
    lastRead = read;
    const elements = read.elements;
    if (verdict.kind === 'accept') return { done: true, value: { verdict, read }, elements };
    if (verdict.kind === 'fail') return { done: false, fail: true, verdict, elements };
    const last = directions.length ? directions[directions.length - 1] : 'up';
    const distance = verdict.clipped && verdict.direction
      ? clippedStroke(verdict.clipped, verdict.direction, read.screenSize, evaluator)
      : undefined;
    return { done: false, direction: verdict.direction || last, distance, verdict, elements };
  };
  // A list unchanged after a swipe is looked at again, run.poll_ms later,
  // before the loop stops on it (swipeUntil's recheckMs).
  const r = await swipeUntil(ctx, {
    max: settings.scrollMaxSwipes, look, stopWhenUnchanged: true, recheckMs: settings.pollMs,
    stroke: ({ direction, last }) => ctx.bridge.scrollStroke({ direction, distance: last.distance }),
  });

  if (r.done) {
    const { verdict, read } = r.value;
    ctx.adjust('reached', reachedMessage(step, r.directions, waited), { swipes: r.swipes, waited_ms: waited });
    return { element: verdict.element, center: tapPoint(verdict.element, read.screenSize) };
  }
  throw new ReachMissError(missMessage(step, lastRead, r.verdict, { directions: r.directions, waited, stopped: r.stopped }, evaluator));
}

// tap, long_press, double_tap, capture_value: the first look is today's;
// only a miss on a step the reach applies to reaches, from that same read.
async function resolveOrReach(step, ctx) {
  // Checked before the read, so a bad pattern costs no device call.
  checkPattern(step.target_pattern);
  const read = await readScreen(ctx);
  try {
    return resolveRead(read, step.target, ctx, step.target_pattern);
  } catch (err) {
    if (!(err instanceof TargetNotFoundError) || !reachApplies(step, ctx)) throw err;
  }
  return reachFrom(step, ctx, read);
}

// For wait_for_element's own poll: whether a read that missed the target
// lists a single whole match above or below the screen, which ends the poll
// at once.
function listedOutOfSight(read, step, evaluator) {
  const verdict = classify(read, step, evaluator);
  return verdict.kind === 'miss' && verdict.direction !== null;
}

module.exports = {
  reachApplies, reachCanApply, letsFail, resolveOrReach, reachFrom, listedOutOfSight, reachWaitFor, classify, ReachMissError, MAX_SETTLE_LOOKS, MAX_STOP_READS, STOP_READ_PAUSE_MS,
};
