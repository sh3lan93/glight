'use strict';

// The one retention core (#537): trace pruning and results retention both
// choose what to delete through it, so the rule is stated once.

const fs = require('fs');
const os = require('os');
const path = require('path');

const { selectStale, mtimeOf, removeEach } = require('../../../src/observe/retention');

const e = (key, mtime) => ({ key, mtime });

describe('selectStale', () => {
  it('keeps the newest `keep` by mtime and returns the rest, newest first', () => {
    const stale = selectStale([e('a', 1), e('c', 3), e('b', 2), e('d', 4)], { keep: 2 });
    expect(stale.map((x) => x.key)).toEqual(['b', 'a']);
  });

  it('keep=1 keeps only the newest', () => {
    expect(selectStale([e('a', 1), e('b', 2)], { keep: 1 }).map((x) => x.key)).toEqual(['a']);
  });

  it('a reserved slot (the run being finalized, excluded by the caller) counts against keep', () => {
    expect(selectStale([e('a', 1), e('b', 2), e('c', 3)], { keep: 2, reserved: 1 }).map((x) => x.key)).toEqual(['b', 'a']);
  });

  it('fewer entries than keep, or none, is nothing stale', () => {
    expect(selectStale([e('a', 1)], { keep: 5 })).toEqual([]);
    expect(selectStale([], { keep: 1 })).toEqual([]);
  });

  it('never mutates its input', () => {
    const input = [e('a', 1), e('b', 2)];
    selectStale(input, { keep: 1 });
    expect(input.map((x) => x.key)).toEqual(['a', 'b']);
  });
});

describe('mtimeOf', () => {
  it('reads the mtime, and a file that raced away reads as the oldest (0)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-retention-'));
    const file = path.join(dir, 'f');
    fs.writeFileSync(file, 'x');
    fs.utimesSync(file, new Date(5e9), new Date(5e9));
    expect(mtimeOf(file)).toBe(5e9);
    expect(mtimeOf(path.join(dir, 'gone'))).toBe(0);
  });
});

describe('removeEach', () => {
  it('counts what it removed and swallows a failure (best-effort)', () => {
    const seen = [];
    const n = removeEach(['a', 'b', 'c'], (x) => {
      seen.push(x);
      if (x === 'b') throw new Error('raced');
    });
    expect(seen).toEqual(['a', 'b', 'c']);
    expect(n).toBe(2);
  });
});
