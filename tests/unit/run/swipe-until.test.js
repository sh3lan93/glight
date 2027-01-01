'use strict';

// The one scroll loop of `glight run` (#619, S28): look, swipe, look, up to a
// most-swipes limit. scroll_to_element runs on it with a fixed direction;
// the reach runs on it with the "the list did not change" stop. These cases
// drive it with scripted looks, so each stop rule is seen on its own.

const { swipeUntil } = require('../../../src/run/actions/scroll');
const { makeRunCtx } = require('../../helpers/run-ctx');
const { makeFakeBridge, el } = require('../../helpers/fake-bridge');

// A look that answers the scripted results in turn (the last one repeats),
// each with a distinct element list unless the script gives one.
function scripted(results) {
  let n = 0;
  const look = jest.fn(async () => {
    const r = results[Math.min(n, results.length - 1)];
    n += 1;
    return { elements: [el(`screen ${n}`)], ...r };
  });
  return look;
}

const swipes = (b) => b.of('swipe').map((c) => c.args[0].direction);

describe('swipeUntil', () => {
  test('done at the first look: no swipe, stopped null, the value handed back', async () => {
    const b = makeFakeBridge();
    const look = scripted([{ done: true, value: 'hit' }]);
    const r = await swipeUntil(makeRunCtx(b), { max: 5, look });
    expect(r).toMatchObject({ done: true, value: 'hit', swipes: 0, directions: [], stopped: null });
    expect(look).toHaveBeenCalledTimes(1);
    expect(b.methods()).toEqual([]);
  });

  test('swipes the direction each look names, and records them in order', async () => {
    const b = makeFakeBridge();
    const look = scripted([
      { done: false, direction: 'up' },
      { done: false, direction: 'down' },
      { done: true, value: 'hit' },
    ]);
    const r = await swipeUntil(makeRunCtx(b), { max: 5, look });
    expect(r).toMatchObject({ done: true, value: 'hit', swipes: 2, directions: ['up', 'down'], stopped: null });
    expect(swipes(b)).toEqual(['up', 'down']);
    expect(look).toHaveBeenCalledTimes(3);
  });

  test('stops at max swipes, handing back the last look', async () => {
    const b = makeFakeBridge();
    const look = scripted([{ done: false, direction: 'up', note: 'last' }]);
    const r = await swipeUntil(makeRunCtx(b), { max: 3, look });
    expect(r).toMatchObject({ done: false, note: 'last', swipes: 3, directions: ['up', 'up', 'up'], stopped: 'max' });
    expect(look).toHaveBeenCalledTimes(4);
    expect(swipes(b)).toEqual(['up', 'up', 'up']);
  });

  test('max 0 looks once and never swipes', async () => {
    const b = makeFakeBridge();
    const look = scripted([{ done: false, direction: 'up' }]);
    const r = await swipeUntil(makeRunCtx(b), { max: 0, look });
    expect(r).toMatchObject({ done: false, swipes: 0, directions: [], stopped: 'max' });
    expect(look).toHaveBeenCalledTimes(1);
    expect(b.methods()).toEqual([]);
  });

  test('fail stops at once without swiping, at the first look or a later one', async () => {
    const b1 = makeFakeBridge();
    const first = await swipeUntil(makeRunCtx(b1), { max: 5, look: scripted([{ done: false, fail: true, why: 'two' }]) });
    expect(first).toMatchObject({ fail: true, why: 'two', swipes: 0, stopped: null });
    expect(b1.methods()).toEqual([]);

    const b2 = makeFakeBridge();
    const later = await swipeUntil(makeRunCtx(b2), {
      max: 5,
      look: scripted([{ done: false, direction: 'up' }, { done: false, fail: true, why: 'two' }]),
    });
    expect(later).toMatchObject({ fail: true, why: 'two', swipes: 1, directions: ['up'], stopped: null });
    expect(swipes(b2)).toEqual(['up']);
  });

  test('with stopWhenUnchanged, a look whose list equals the one before stops the loop', async () => {
    const b = makeFakeBridge();
    const same = [el('End of list')];
    const look = scripted([
      { done: false, direction: 'up' },
      { done: false, direction: 'up', elements: same },
      { done: false, direction: 'up', elements: same },
    ]);
    const r = await swipeUntil(makeRunCtx(b), { max: 10, look, stopWhenUnchanged: true });
    expect(r).toMatchObject({ done: false, swipes: 2, directions: ['up', 'up'], stopped: 'unchanged', elements: same });
    // The unchanged list is looked at once more before the loop stops (#619
    // review round 1), so 4 looks: that look is not a swipe.
    expect(look).toHaveBeenCalledTimes(4);
  });

  test('with stopWhenUnchanged, a stale list after a swipe is looked at again, recheckMs later', async () => {
    const b = makeFakeBridge();
    const old = [el('Before the swipe')];
    const look = scripted([
      { done: false, direction: 'up', elements: old },
      { done: false, direction: 'up', elements: old },
      { done: true, value: 'hit' },
    ]);
    const ctx = makeRunCtx(b);
    const sleep = jest.spyOn(ctx.clock, 'sleep');
    const r = await swipeUntil(ctx, { max: 10, look, stopWhenUnchanged: true, recheckMs: 700 });
    expect(r).toMatchObject({ done: true, value: 'hit', swipes: 1, stopped: null });
    expect(sleep).toHaveBeenCalledWith(700);
    expect(look).toHaveBeenCalledTimes(3);
  });

  test('without stopWhenUnchanged, an unchanged list swipes on to max (scroll_to_element)', async () => {
    const b = makeFakeBridge();
    const same = [el('End of list')];
    const look = scripted([{ done: false, direction: 'up', elements: same }]);
    const r = await swipeUntil(makeRunCtx(b), { max: 4, look });
    expect(r).toMatchObject({ swipes: 4, stopped: 'max' });
  });

  test('an unchanged list that the look accepts is a hit, not a stop', async () => {
    const b = makeFakeBridge();
    const same = [el('Checkout')];
    const look = scripted([
      { done: false, direction: 'up', elements: same },
      { done: true, value: 'hit', elements: same },
    ]);
    const r = await swipeUntil(makeRunCtx(b), { max: 10, look, stopWhenUnchanged: true });
    expect(r).toMatchObject({ done: true, value: 'hit', swipes: 1, stopped: null });
  });

  test('a device error in a swipe or a look propagates', async () => {
    const broken = makeFakeBridge({ methods: { swipe: () => { throw new Error('device gone'); } } });
    await expect(swipeUntil(makeRunCtx(broken), { max: 3, look: scripted([{ done: false, direction: 'up' }]) }))
      .rejects.toThrow('device gone');
    const look = jest.fn(async () => { throw new Error('list failed'); });
    await expect(swipeUntil(makeRunCtx(makeFakeBridge()), { max: 3, look })).rejects.toThrow('list failed');
  });
});
