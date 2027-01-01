'use strict';

const { describeTarget } = require('../resolve');
const { checkPattern, readScreen, resolveRead, resolveOnScreen } = require('./gestures');
const { reachApplies, reachFrom, listedOutOfSight } = require('../reach');

// wait_for_element: look at the screen until the target resolves or the
// step's timeout lapses. Only a miss is polled again; any other error (a
// device fault) propagates at once.
//
// With run.auto_reach on (#619) the poll keeps today's partial rule and its
// own budget; a look that lists the whole target above or below the screen
// ends it at once, and the reach scrolls from that look. A budget spent
// with nothing found hands the last look to the reach too, which then does
// not wait a second time: its wait is the time this poll spent.
async function waitForElement(step, ctx) {
  const reaches = reachApplies(step, ctx);
  const startedAt = ctx.clock.now();
  checkPattern(step.target_pattern);
  const { outcome, timeoutMs } = await ctx.pollUntil(step, async () => {
    const read = await readScreen(ctx);
    try {
      return { done: true, value: resolveRead(read, step.target, ctx, step.target_pattern) };
    } catch (err) {
      if (err.name !== 'TargetNotFoundError') throw err;
      if (reaches && listedOutOfSight(read, step, ctx.evaluator)) return { done: true, reach: true, read };
      return { done: false, error: err, read };
    }
  });
  if (outcome.done && !outcome.reach) return;
  if (reaches) {
    await reachFrom(step, ctx, outcome.read, { startedAt, wait: false });
    return;
  }
  throw new Error(`timed out after ${timeoutMs}ms: ${outcome.error.message}`);
}

// wait_for_element_gone: look until the target no longer resolves. It acts
// on no match, so several matches are neither noted nor an adjustment.
async function waitForElementGone(step, ctx) {
  const { outcome, timeoutMs } = await ctx.pollUntil(step, async () => {
    try {
      await resolveOnScreen(step.target, { ...ctx, observe: () => {}, adjust: () => {} }, step.target_pattern);
      return { done: false };
    } catch (err) {
      if (err.name !== 'TargetNotFoundError') throw err;
      return { done: true };
    }
  });
  if (!outcome.done) {
    throw new Error(`timed out after ${timeoutMs}ms: target ${describeTarget(step.target, step.target_pattern)} is still on screen`);
  }
}

// wait_for_loading_complete: done once TWO consecutive looks show no element
// matching a configured loading-indicator label (run.loading_indicator_labels):
// a single quiet look can sit between two phases of a load. With nothing to look for,
// the step cannot know what "loading" is; it passes after the two quiet looks
// and says so on the step rather than passing silently, as a note and a
// `loading_unchecked` adjustment (#617).
async function waitForLoadingComplete(step, ctx) {
  const labels = ctx.settings.loadingLabels;
  if (labels.length === 0) {
    ctx.observe('no loading_indicator_labels configured (run.loading_indicator_labels): passed after two stable looks without checking for an indicator');
    ctx.adjust('loading_unchecked', 'no loading indicator labels are configured (run.loading_indicator_labels), so the wait passed after two stable looks without checking for one');
  }

  let stable = 0;
  const { outcome, timeoutMs } = await ctx.pollUntil(step, async () => {
    const elements = await ctx.bridge.listElements();
    const list = Array.isArray(elements) ? elements : [];
    const shown = labels.filter((label) => list.some((e) => ctx.evaluator.matches(e, label)));
    if (shown.length === 0) {
      stable += 1;
      return { done: stable >= 2 };
    }
    stable = 0;
    return { done: false, shown };
  });
  if (!outcome.done) {
    const shown = (outcome.shown || []).map((l) => JSON.stringify(l)).join(', ');
    throw new Error(`timed out after ${timeoutMs}ms: a loading indicator is still on screen: ${shown}`);
  }
}

module.exports = { waitForElement, waitForElementGone, waitForLoadingComplete };
