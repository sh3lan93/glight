'use strict';

// recoverLabels puts back the label mobilecli drops from Flutter controls on an
// iOS simulator, taken from the raw XCUITest tree (#606). Fixtures are real
// captures: tests/fixtures/device/ios-flutter-labels/README.md.

const fs = require('fs');
const path = require('path');

const { parseElements } = require('../../../src/device/element-model');
const { recoverLabels, hasBareControl } = require('../../../src/device/raw-label-recovery');

const FX = path.join(__dirname, '../../fixtures/device/ios-flutter-labels');
const listOf = (name) => parseElements(fs.readFileSync(path.join(FX, `${name}.json-format.txt`), 'utf8'));
const rawOf = (name) => JSON.parse(fs.readFileSync(path.join(FX, `${name}.raw-format.json`), 'utf8'));

const at = (els, x, y) => els.filter((e) => e.coordinates.x === x && e.coordinates.y === y);
const labels = (els) => els.map((e) => e.label).filter(Boolean);

// Depth-first visit of a raw tree, for tests that edit a node in place.
function eachNode(node, fn) {
  fn(node);
  for (const c of node.children || []) eachNode(c, fn);
}
function rawNode(tree, label) {
  let found = null;
  eachNode(tree, (n) => {
    if (n.label === label) found = n;
  });
  return found;
}

describe('recoverLabels', () => {
  test('fills the stock counter app + button with "Increment" as its label only', () => {
    const els = listOf('stock');
    const out = recoverLabels(els, rawOf('stock'));
    const [plus] = at(out, 330, 768);
    expect(plus.label).toBe('Increment');
    expect(plus.text).toBeUndefined();
    expect(plus.type).toBe('Button');
    // the input is not mutated
    expect(at(els, 330, 768)[0].label).toBeUndefined();
  });

  test('the raw result also works as the JSON string the tool sends', () => {
    const out = recoverLabels(listOf('stock'), JSON.stringify(rawOf('stock')));
    expect(at(out, 330, 768)[0].label).toBe('Increment');
  });

  test('fills every bare FloatingActionButton of the FAB screen', () => {
    const out = recoverLabels(listOf('fab'), rawOf('fab'));
    expect(at(out, 173, 392)[0].label).toBe('FabText');
    expect(at(out, 173, 448)[0].label).toBe('FabBoth\nFabTip');
    expect(at(out, 173, 504)[0].label).toBe('FabSem');
    expect(at(out, 330, 768)[0].label).toBe('Increment');
  });

  test('a label the list already has is never overwritten, and other elements are left alone', () => {
    const els = listOf('fab');
    const out = recoverLabels(els, rawOf('fab'));
    // Tooltip(TipOnly) around ElevatedButton(Wrapped): the list keeps Wrapped
    expect(at(out, 146, 560)[0].label).toBe('Wrapped');
    expect(at(out, 177, 608)[0].label).toBe('IconSem');
    expect(out.filter((e) => e.type !== 'Button')).toEqual(els.filter((e) => e.type !== 'Button'));
  });

  test('a bare element whose type is not a control is not filled, even with a labelled raw node at its frame', () => {
    const els = listOf('stock');
    // the ConstrainedBox at 0,0 402x874 shares its frame with the raw
    // Application node labelled "Stock"
    const out = recoverLabels(els, rawOf('stock'));
    expect(at(out, 0, 0).every((e) => e.label === undefined)).toBe(true);
    expect(labels(out)).not.toContain('Stock');
  });

  test('two labelled raw nodes at the frame: the elementType that matches the control picks one', () => {
    // Make the Wrapped button bare: the raw tree then offers TipOnly (Other, 1)
    // and Wrapped (Button, 9) at its frame; only the Button matches.
    const els = listOf('fab').map((e) => (e.label === 'Wrapped' ? { ...e, label: undefined } : e));
    const out = recoverLabels(els, rawOf('fab'));
    expect(at(out, 146, 560)[0].label).toBe('Wrapped');
  });

  test('ambiguous: when the elementType cannot pick one, nothing is guessed', () => {
    const els = listOf('fab').map((e) => (e.label === 'Wrapped' ? { ...e, label: undefined } : e));
    const raw = rawOf('fab');
    rawNode(raw, 'TipOnly').elementType = 9; // now two labelled Buttons share the frame
    const out = recoverLabels(els, raw);
    expect(at(out, 146, 560)[0].label).toBeUndefined();
    // the rest of the screen is still recovered
    expect(at(out, 330, 768)[0].label).toBe('Increment');
  });

  test('never fills a label another element at that frame already carries', () => {
    // A bare Button twin beside the labelled Wrapped button, same frame.
    const els = listOf('fab');
    const wrapped = els.find((e) => e.label === 'Wrapped');
    const twin = { ...wrapped, ref: '@e99', label: undefined };
    const out = recoverLabels([...els, twin], rawOf('fab'));
    expect(out.filter((e) => e.label === 'Wrapped')).toHaveLength(1);
    expect(out[out.length - 1].label).toBeUndefined();
  });

  test('two bare controls at one frame get the label once, not twice', () => {
    const els = listOf('stock');
    const plus = at(els, 330, 768)[0];
    const out = recoverLabels([...els, { ...plus, ref: '@e99' }], rawOf('stock'));
    expect(out.filter((e) => e.label === 'Increment')).toHaveLength(1);
  });

  test.each([
    ['an Android uiautomator hierarchy as a JSON string', JSON.stringify({
      hierarchy: { node: { '@class': 'android.widget.FrameLayout', '@bounds': '[0,0][1080,2400]', node: [
        { '@class': 'android.widget.Button', '@content-desc': 'Increment', '@bounds': '[330,768][386,824]' },
      ] } },
    })],
    ['the same hierarchy as an object', {
      hierarchy: { node: { '@class': 'android.widget.Button', '@content-desc': 'Increment', '@bounds': '[330,768][386,824]' } },
    }],
    ['garbage text', 'Raw UI hierarchy is not supported in legacy robot mode'],
    ['null', null],
    ['a number', 42],
    ['a node without a frame', { elementType: 9, label: 'Increment' }],
    ['a node whose frame is not numeric', { elementType: 9, label: 'Increment', frame: { X: '330', Y: 768, Width: 56, Height: 56 } }],
  ])('a raw result that is not an XCUITest tree (%s) leaves the list unchanged', (_name, raw) => {
    const els = listOf('stock');
    expect(recoverLabels(els, raw)).toEqual(els);
  });

  describe('stale screen: the raw read must show the same screen as the list', () => {
    test('a labelled element missing from the raw tree means the screen changed: nothing is filled', () => {
      const raw = rawOf('stock');
      rawNode(raw, '0').label = '1'; // the counter ticked between the two reads
      const out = recoverLabels(listOf('stock'), raw);
      expect(at(out, 330, 768)[0].label).toBeUndefined();
    });

    test('a labelled element at another frame in the raw tree means the screen changed: nothing is filled', () => {
      const raw = rawOf('stock');
      rawNode(raw, 'You have pushed the button this many times:').frame.Y = 500; // scrolled
      const out = recoverLabels(listOf('stock'), raw);
      expect(at(out, 330, 768)[0].label).toBeUndefined();
    });

    test('a list with no labelled element has nothing to anchor on: nothing is filled', () => {
      const bare = listOf('stock').filter((e) => !e.label);
      const out = recoverLabels(bare, rawOf('stock'));
      expect(out).toEqual(bare);
    });
  });
});

describe('hasBareControl', () => {
  test('true for a list with a bare Button', () => {
    expect(hasBareControl(listOf('stock'))).toBe(true);
  });

  test('false when every control carries a label, text, name or value, and bare containers do not count', () => {
    expect(hasBareControl(listOf('stock').filter((e) => e.type !== 'Button'))).toBe(false);
    expect(hasBareControl([
      { type: 'Button', text: 'Go', coordinates: { x: 0, y: 0, width: 1, height: 1 } },
      { type: 'TextField', value: 'abc', coordinates: { x: 0, y: 0, width: 1, height: 1 } },
      { type: 'Switch', name: 'wifi', coordinates: { x: 0, y: 0, width: 1, height: 1 } },
      { type: 'ConstrainedBox', coordinates: { x: 0, y: 0, width: 1, height: 1 } },
    ])).toBe(false);
  });

  test('false for an empty list or a non-array', () => {
    expect(hasBareControl([])).toBe(false);
    expect(hasBareControl(null)).toBe(false);
  });
});
