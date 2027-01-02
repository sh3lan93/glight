'use strict';

const { centredSwipe, centredStroke } = require('../../../src/device/swipe-geometry');

// The endpoint a {direction,x,y,distance} swipe lands on: every mobile-mcp
// robot (0.0.55 and 1.0.5) moves the start `distance` pixels in `direction`.
function endOf({ x, y, distance }, direction) {
  switch (direction) {
    case 'up': return [x, y - distance];
    case 'down': return [x, y + distance];
    case 'left': return [x - distance, y];
    case 'right': return [x + distance, y];
    default: throw new Error(direction);
  }
}

// mobile-mcp 0.0.55 AndroidRobot's direction-only endpoints, restated:
// centre ± 30% of the axis dimension.
function adbEndpoints({ width, height }, direction) {
  const cx = Math.floor(width / 2);
  const cy = Math.floor(height / 2);
  const hi = (n) => Math.floor(n * 0.8);
  const lo = (n) => Math.floor(n * 0.2);
  switch (direction) {
    case 'up': return [[cx, hi(height)], [cx, lo(height)]];
    case 'down': return [[cx, lo(height)], [cx, hi(height)]];
    case 'left': return [[hi(width), cy], [lo(width), cy]];
    case 'right': return [[lo(width), cy], [hi(width), cy]];
    default: throw new Error(direction);
  }
}

describe('centredSwipe', () => {
  test('1080x2400 up is (540,1920) -> (540,480)', () => {
    const g = centredSwipe({ width: 1080, height: 2400 }, 'up');
    expect(g).toEqual({ x: 540, y: 1920, distance: 1440 });
    expect(endOf(g, 'up')).toEqual([540, 480]);
  });

  test.each([
    [1080, 2400],
    [1179, 2556],
  ])('all four directions at %ix%i match the pre-1.x adb endpoints exactly', (width, height) => {
    for (const direction of ['up', 'down', 'left', 'right']) {
      const g = centredSwipe({ width, height }, direction);
      const [start, end] = adbEndpoints({ width, height }, direction);
      expect([direction, [g.x, g.y]]).toEqual([direction, start]);
      expect([direction, endOf(g, direction)]).toEqual([direction, end]);
      expect(Number.isInteger(g.distance) && g.distance > 0).toBe(true);
    }
  });

  test('odd size 1179x2556 concrete values', () => {
    expect(centredSwipe({ width: 1179, height: 2556 }, 'down')).toEqual({ x: 589, y: 511, distance: 1533 });
    expect(centredSwipe({ width: 1179, height: 2556 }, 'left')).toEqual({ x: 943, y: 1278, distance: 708 });
  });

  test('throws on an unknown direction', () => {
    expect(() => centredSwipe({ width: 1080, height: 2400 }, 'sideways')).toThrow(/direction/i);
    expect(() => centredSwipe({ width: 1080, height: 2400 }, undefined)).toThrow(/direction/i);
  });
});

describe('centredStroke (the reach\'s stroke, #622)', () => {
  const size = { width: 402, height: 874 };

  test.each([
    ['up', { x: 201, y: 611, x2: 201, y2: 262, distance: 349 }],
    ['down', { x: 201, y: 263, x2: 201, y2: 612, distance: 349 }],
    ['left', { x: 281, y: 437, x2: 121, y2: 437, distance: 160 }],
    ['right', { x: 121, y: 437, x2: 281, y2: 437, distance: 160 }],
  ])('%s: 40%% of the axis, centred', (direction, expected) => {
    expect(centredStroke(size, direction)).toEqual(expected);
  });

  test('a given distance keeps the centre', () => {
    expect(centredStroke(size, 'up', 127)).toEqual({ x: 201, y: 500, x2: 201, y2: 373, distance: 127 });
    expect(centredStroke(size, 'down', 127)).toEqual({ x: 201, y: 374, x2: 201, y2: 501, distance: 127 });
  });

  test('every coordinate is a whole number on the screen, at odd sizes too', () => {
    for (const odd of [size, { width: 1179, height: 2556 }, { width: 393, height: 851 }]) {
      for (const direction of ['up', 'down', 'left', 'right']) {
        const g = centredStroke(odd, direction);
        for (const n of [g.x, g.x2]) expect(Number.isInteger(n) && n >= 0 && n < odd.width).toBe(true);
        for (const n of [g.y, g.y2]) expect(Number.isInteger(n) && n >= 0 && n < odd.height).toBe(true);
      }
    }
  });

  test('throws on an unknown direction', () => {
    expect(() => centredStroke(size, 'sideways')).toThrow(/direction/i);
    expect(() => centredStroke(size, undefined)).toThrow(/direction/i);
  });
});
