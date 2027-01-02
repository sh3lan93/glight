'use strict';

const { resolveStep, directionOf } = require('./gestures');

// THE one loop of `glight run` that swipes until a target resolves (#619,
// S28): look, swipe, look, ... up to `max` swipes. scroll_to_element runs it
// with a fixed direction; the reach (src/run/reach.js) runs it with the
// "the list did not change" stop, its strict look and its own stroke.
//
// `stroke({ direction, last })` moves the page between two looks, `last` being
// the look that asked for it. The default is the bridge's swipe.
//
// `look({ swipes, directions })` reads the screen and answers either
// `{ done: true, value, elements }` (found: stop) or
// `{ done: false, direction, elements, fail?, ... }`: not yet, swipe
// `direction` next; `fail: true` means stop now without swiping (the look
// already knows no swipe can help). Whatever else a look returns is handed
// back with the last look.
//
// Returns the last look plus `swipes` (how many were made), `directions`
// (each swipe's, in order) and `stopped`: null when the look decided (done
// or fail), 'max' when `max` swipes were made, 'unchanged' when
// `stopWhenUnchanged` is set and a look after a swipe listed exactly the
// elements the one before it did (the page has stopped scrolling). A fail
// wins over an unchanged list, so its reason is never lost. A device error
// in a look or a swipe propagates at once.
//
// Before it stops on an unchanged list, it looks once more, `recheckMs`
// later (#619 review round 1): a real engine can answer the first look
// after a swipe with the tree from before it (Android refreshes the
// accessibility tree from throttled scroll events), and stopping on that
// stale list would fail the very case the reach exists for. Only a list
// that is still the same at that look stops the loop; otherwise that look
// is the loop's next. The look again is not a swipe. scroll_to_element
// never sets stopWhenUnchanged, so its calls are unchanged.
async function swipeUntil(ctx, {
  max, look, stopWhenUnchanged = false, recheckMs = 0,
  stroke = ({ direction }) => ctx.bridge.swipe({ direction }),
}) {
  const directions = [];
  let last = await look({ swipes: 0, directions: [] });
  for (;;) {
    const swipes = directions.length;
    if (last.done || last.fail) return { ...last, swipes, directions, stopped: null };
    if (swipes >= max) return { ...last, swipes, directions, stopped: 'max' };
    await stroke({ direction: last.direction, last });
    directions.push(last.direction);
    const unchanged = (a) => stopWhenUnchanged && !a.done && !a.fail &&
      JSON.stringify(last.elements) === JSON.stringify(a.elements);
    let next = await look({ swipes: directions.length, directions: directions.slice() });
    if (unchanged(next)) {
      if (recheckMs > 0) await ctx.clock.sleep(recheckMs);
      next = await look({ swipes: directions.length, directions: directions.slice() });
      if (unchanged(next)) return { ...next, swipes: directions.length, directions, stopped: 'unchanged' };
    }
    last = next;
  }
}

// scroll_to_element: look for the target, swiping `step.value` (default up)
// between looks, up to run.scroll_max_swipes swipes. Only a miss is retried;
// a device fault propagates at once. It keeps today's partial first-match
// rule and never stops on an unchanged list (#619 decision log).
async function scrollToElement(step, ctx) {
  const direction = directionOf(step, 'up');
  const max = ctx.settings.scrollMaxSwipes;
  const look = async () => {
    try {
      return { done: true, value: await resolveStep(step, ctx) };
    } catch (err) {
      if (err.name !== 'TargetNotFoundError') throw err;
      return { done: false, direction, error: err };
    }
  };
  const r = await swipeUntil(ctx, { max, look });
  if (r.done) return r.value;
  throw new Error(`${r.error.message} (after ${max} swipes ${direction})`);
}

module.exports = { scrollToElement, swipeUntil };
