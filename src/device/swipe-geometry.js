'use strict';

// Geometry for a direction-only swipe: start at centre + 30% of the axis
// dimension and travel 60% of it, i.e. centre ± 30% (#199).
//
// Why glight computes this instead of letting the engine choose: mobile-mcp
// 0.0.55's adb and WDA robots used exactly this proportional travel, but 1.0.5
// routes every device through mobilecli, whose direction-only swipe is a fixed
// 400px centred stroke — about a third of the old travel on a phone, so
// scroll-to-element needs ~3x the swipes. Every robot in both versions reads an
// explicit {x, y, distance} the same way (start at x,y; move `distance` px in
// `direction`), so sending it pins identical behaviour on either pin.
//
// Kept pure and in its own module (not inside DeviceBridge) so the arithmetic
// is testable without an engine fake and the bridge stays a thin wrapper.
// There is deliberately no platform branch: proportional geometry is what makes
// it platform-agnostic.
//
// The integer formulas mirror 0.0.55's AndroidRobot (`Math.floor(n * 0.8)`,
// `Math.floor(n * 0.2)`, centre `floor(n / 2)`) so the endpoints match its old
// ones pixel-for-pixel, floating-point rounding included.
function centredSwipe({ width, height }, direction) {
  const hi = (n) => Math.floor(n * 0.8);
  const lo = (n) => Math.floor(n * 0.2);
  const cx = Math.floor(width / 2);
  const cy = Math.floor(height / 2);
  switch (direction) {
    case 'up': return { x: cx, y: hi(height), distance: hi(height) - lo(height) };
    case 'down': return { x: cx, y: lo(height), distance: hi(height) - lo(height) };
    case 'left': return { x: hi(width), y: cy, distance: hi(width) - lo(width) };
    case 'right': return { x: lo(width), y: cy, distance: hi(width) - lo(width) };
    default:
      // The CLI validates directions first; this guards other callers from a
      // swipe with undefined geometry.
      throw new Error(`Unknown swipe direction "${direction}".`);
  }
}

// A slower, shorter stroke for `glight run`'s reach (#619, #622): centred on
// the screen, `distance` px long (default 40% of the axis), from centre +
// distance/2 to centre - distance/2 for 'up' (the finger moves up), mirrored
// for down, left and right. x,y is where it starts, x2,y2 where it ends.
//
// Why 40%, and why the mobilecli engine gets a drag (see
// DeviceBridge#scrollStroke): measured on a 402x874 iPhone, mobilecli's iOS
// swipe lasts 0.1 s, so it flings: the page travels about 2.95x the stroke and
// slides for 2-3.5 s. Its drag (0.8 s of finger travel, no hold) travels
// about 1.4x the stroke and stops in about 1.5 s, so one stroke moves the page
// by less than a screen and nothing is scrolled past. On Android drag and
// swipe move the page alike (about 1.04x).
function centredStroke({ width, height }, direction, distance) {
  if (!['up', 'down', 'left', 'right'].includes(direction)) {
    throw new Error(`Unknown swipe direction "${direction}".`);
  }
  const vertical = direction === 'up' || direction === 'down';
  const length = distance === undefined ? Math.floor((vertical ? height : width) * 0.4) : Math.floor(distance);
  const cx = Math.floor(width / 2);
  const cy = Math.floor(height / 2);
  // Towards the smaller coordinate for up and left.
  const sign = direction === 'up' || direction === 'left' ? 1 : -1;
  const start = (centre) => centre + sign * Math.floor(length / 2);
  const x = vertical ? cx : start(cx);
  const y = vertical ? start(cy) : cy;
  return {
    x,
    y,
    x2: vertical ? cx : x - sign * length,
    y2: vertical ? y - sign * length : cy,
    distance: length,
  };
}

module.exports = { centredSwipe, centredStroke };
