'use strict';

const { finiteBounds } = require('../assertion/evaluator');
const { centerOf } = require('./element-model');

// Where a tap on an element lands (#616). An element's `center` is the
// midpoint of its full bounds (src/device/element-model.js), which is off
// screen when more than half of the element is clipped by a screen edge, and
// the engine drops a touch sent off screen. So an element whose bounds cross
// an edge and still overlap the screen is tapped at the centre of the part
// inside the screen rect [0,0,width,height]. The point is floored and clamped
// to [0,width-1] x [0,height-1], so a 1 px sliver is tapped on its pixel and
// never on the edge line.
//
// Every other element keeps its own `center`: one fully on screen (ending on
// the edge counts as inside), one without finite bounds, one wholly off
// screen (no visible part to aim at), and any element when the screen size
// is missing or invalid. An element without `center` falls back to the
// midpoint of its bounds, computed as element-model computes `center`.

function ownCenter(element) {
  return Array.isArray(element.center) ? element.center : centerOf(element.bounds);
}

function validSize(size) {
  return Boolean(size) && Number.isFinite(size.width) && Number.isFinite(size.height) &&
    size.width > 0 && size.height > 0;
}

/**
 * @param {object} element  an element of `glight elements`
 * @param {{width: number, height: number}} [screenSize]
 * @returns {number[]} [x, y]
 */
function tapPoint(element, screenSize) {
  const b = finiteBounds(element);
  if (!b || !validSize(screenSize)) return ownCenter(element);
  const { width: w, height: h } = screenSize;
  const [x1, y1, x2, y2] = b;
  const crossesEdge = x1 < 0 || y1 < 0 || x2 > w || y2 > h;
  const vx1 = Math.max(x1, 0);
  const vy1 = Math.max(y1, 0);
  const vx2 = Math.min(x2, w);
  const vy2 = Math.min(y2, h);
  const overlaps = vx1 < vx2 && vy1 < vy2;
  if (!crossesEdge || !overlaps) return ownCenter(element);
  const clamp = (v, max) => Math.min(Math.max(v, 0), max);
  return [
    clamp(Math.floor((vx1 + vx2) / 2), w - 1),
    clamp(Math.floor((vy1 + vy2) / 2), h - 1),
  ];
}

module.exports = { tapPoint };
