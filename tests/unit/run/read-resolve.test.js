'use strict';

// resolveOnScreen split into a read and a resolve (#619), so the reach can
// reuse the list its first look read instead of reading the screen again.
// Together they make the same calls in the same order as resolveOnScreen.

const { FatalStepError } = require('../../../src/run/fatal');
const { readScreen, resolveRead, resolveOnScreen } = require('../../../src/run/actions/gestures');
const { makeRunCtx } = require('../../helpers/run-ctx');
const { makeFakeBridge, el } = require('../../helpers/fake-bridge');

const SIZE = { width: 400, height: 800 };

describe('readScreen', () => {
  test('lists the elements, then reads the screen size', async () => {
    const list = [el('Home')];
    const b = makeFakeBridge({ elements: [list], screenSize: SIZE });
    expect(await readScreen(makeRunCtx(b))).toEqual({ elements: list, screenSize: SIZE });
    expect(b.methods()).toEqual(['listElements', 'getScreenSize']);
  });
});

describe('resolveRead', () => {
  test('resolves against the read it is given, with no device call', async () => {
    const b = makeFakeBridge({ screenSize: SIZE });
    const hit = el('Home', { center: [7, 8] });
    const r = resolveRead({ elements: [hit], screenSize: SIZE }, 'Home', makeRunCtx(b));
    expect(r.element).toBe(hit);
    expect(b.methods()).toEqual([]);
  });

  test('several matches: observes and records first_of_many, in the same words', () => {
    const lines = [];
    const adjusted = [];
    const ctx = makeRunCtx(makeFakeBridge(), {
      observe: (l) => lines.push(l),
      adjust: (kind, message) => adjusted.push([kind, message]),
    });
    resolveRead({ elements: [el('Home'), el('Home again')], screenSize: SIZE }, 'Home', ctx);
    expect(lines).toEqual(['target "Home" matched 2 elements; used the first']);
    expect(adjusted).toEqual([['first_of_many', 'target "Home" matched 2 elements; used the first']]);
  });

  test('a miss is a TargetNotFoundError', () => {
    let err;
    try {
      resolveRead({ elements: [el('Other')], screenSize: SIZE }, 'Home', makeRunCtx(makeFakeBridge()));
    } catch (e) { err = e; }
    expect(err.name).toBe('TargetNotFoundError');
  });

  test('an invalid pattern is fatal', () => {
    expect(() => resolveRead({ elements: [el('Home')], screenSize: SIZE }, undefined, makeRunCtx(makeFakeBridge()), '('))
      .toThrow(FatalStepError);
  });
});

describe('resolveOnScreen', () => {
  test('an invalid pattern is fatal before the screen is read', async () => {
    const b = makeFakeBridge({ elements: [[el('Home')]] });
    const err = await resolveOnScreen(undefined, makeRunCtx(b), '(').catch((e) => e);
    expect(err).toBeInstanceOf(FatalStepError);
    expect(b.methods()).toEqual([]);
  });

  test('reads then resolves: the same calls as a read followed by a resolve', async () => {
    const b = makeFakeBridge({ elements: [[el('Home', { center: [3, 4] })]], screenSize: SIZE });
    const r = await resolveOnScreen('Home', makeRunCtx(b));
    expect(r.center).toEqual([3, 4]);
    expect(b.methods()).toEqual(['listElements', 'getScreenSize']);
  });
});
