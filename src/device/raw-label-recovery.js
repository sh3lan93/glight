'use strict';

// Recovers the label mobilecli drops from Flutter controls on an iOS simulator
// (#606, upstream mobile-next/mobilecli#643). For a Flutter debug build mobilecli
// 1.0.25 builds `dump ui` from Flutter semantics, and every FloatingActionButton
// and every IconButton labelled only by a tooltip arrives as a bare
// `{type:"Button", rect}`. The raw XCUITest tree (`format: "raw"`) still has the
// label, on a node with the same frame. This is the iOS half of #457.
//
// Pure: it takes the element list as parseElements returns it (mobile-mcp's
// json objects: type/text/label/name/value/coordinates) and the raw result, and
// returns the list with `label` filled on the controls it can match without
// guessing. normalize then reads that label as accessibility_label. Remove this
// when the pinned mobilecli keeps those labels (tracked in
// .github/upstream-watch.json).

const { resolveBounds, nullable } = require('./element-model');
const { ownValue } = require('../util/own-key');

// XCUIElementType values (Apple's XCUIAutomation XCUIElementTypes.h, where each
// value is explicit) for the control types the json list names. Only these are
// candidates: a bare container (ConstrainedBox, PointerListener, Other) is not
// something a step targets, and recovering it would cost the raw read on
// screens that have no bare control.
const CONTROL_ELEMENT_TYPES = {
  Button: 9,
  Slider: 33,
  Switch: 40,
  Toggle: 41,
  Link: 42,
  SearchField: 45,
  TextField: 49,
  SecureTextField: 50,
  Cell: 75,
};

function isBare(e) {
  return ['text', 'label', 'name', 'value'].every((k) => nullable(e[k]) === null);
}

function isBareControl(e) {
  return !!e && typeof e === 'object' && Object.hasOwn(CONTROL_ELEMENT_TYPES, e.type) && isBare(e);
}

// The bridge asks this before paying for the raw read.
function hasBareControl(elements) {
  return Array.isArray(elements) && elements.some(isBareControl);
}

// mobilecli rounds each of x, y, width and height of the json rect on its own,
// so the raw frame is compared the same way, never through a rounded far edge.
function elementKey(e) {
  const b = resolveBounds(e);
  return b ? b.map(Math.round).join(',') : null;
}

function frameKey(f) {
  const [x, y, w, h] = [f.X, f.Y, f.Width, f.Height].map(Math.round);
  return [x, y, x + w, y + h].join(',');
}

function isNode(n) {
  if (!n || typeof n !== 'object' || !Number.isFinite(n.elementType)) return false;
  const f = n.frame;
  return !!f && typeof f === 'object' && [f.X, f.Y, f.Width, f.Height].every(Number.isFinite);
}

// The labelled nodes of an XCUITest tree, grouped by frame. Empty or null when
// the result is not one: Android answers raw with its uiautomator hierarchy, and
// the legacy engine with an error, so anything else leaves the list as it is.
// mobile-mcp sends the tree as a JSON string; the client usually parses it.
function labelledNodesByFrame(raw) {
  let root = raw;
  if (typeof root === 'string') {
    try {
      root = JSON.parse(root);
    } catch (_e) {
      return null;
    }
  }
  // A node that is not XCUITest-shaped is skipped with its subtree, so any
  // other tree yields no labelled node, and sameScreen then refuses it.
  const byFrame = new Map();
  const stack = [root];
  while (stack.length) {
    const n = stack.pop();
    if (!isNode(n)) continue;
    if (typeof n.label === 'string' && n.label !== '') {
      const key = frameKey(n.frame);
      if (!byFrame.has(key)) byFrame.set(key, []);
      byFrame.get(key).push(n);
    }
    if (Array.isArray(n.children)) stack.push(...n.children);
  }
  return byFrame;
}

// The list and the raw tree come from two reads, and the screen may change in
// between (a counter ticks, a list scrolls, a route pushes). A label taken from
// a newer screen must never land on a control of the older one, so the raw
// tree must first show every label the list has, at the same frame. A list with
// no label to check proves nothing, so it is not recovered either.
function sameScreen(elements, byFrame) {
  let anchors = 0;
  for (const e of elements) {
    const label = nullable(e.label);
    if (label === null) continue;
    anchors += 1;
    const nodes = byFrame.get(elementKey(e)) || [];
    if (!nodes.some((n) => n.label === label)) return false;
  }
  return anchors > 0;
}

function recoverLabels(elements, raw) {
  if (!hasBareControl(elements)) return elements;
  const byFrame = labelledNodesByFrame(raw);
  if (!byFrame || !sameScreen(elements, byFrame)) return elements;

  // What each frame already shows, so a recovered label never doubles one that
  // is on the list (element_count would count it twice), including one this
  // loop has just filled on a twin.
  const shown = new Map();
  const show = (key, value) => {
    if (value === null) return;
    if (!shown.has(key)) shown.set(key, new Set());
    shown.get(key).add(value);
  };
  for (const e of elements) {
    const key = elementKey(e);
    if (key === null) continue;
    show(key, nullable(e.label));
    show(key, nullable(e.text));
  }

  return elements.map((e) => {
    if (!isBareControl(e)) return e;
    const key = elementKey(e);
    if (key === null) return e;
    let nodes = byFrame.get(key) || [];
    if (nodes.length > 1) nodes = nodes.filter((n) => n.elementType === ownValue(CONTROL_ELEMENT_TYPES, e.type));
    // Exactly one, or none: two labels at one frame that the type cannot tell
    // apart are never guessed between.
    if (nodes.length !== 1) return e;
    const { label } = nodes[0];
    if (shown.get(key)?.has(label)) return e;
    show(key, label);
    return { ...e, label };
  });
}

module.exports = { recoverLabels, hasBareControl, CONTROL_ELEMENT_TYPES };
