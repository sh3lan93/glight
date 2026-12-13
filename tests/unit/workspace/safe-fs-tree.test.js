'use strict';

// workspaceTree / removeWorkspaceTree (#537): a workspace directory removed
// whole, through the same checked walk as every other removal. A link anywhere
// in the tree refuses the whole tree before anything is deleted.

const fs = require('fs');
const path = require('path');

const { workspaceTree, removeWorkspaceTree } = require('../../../src/workspace/safe-fs');
const {
  makeSafeFsFixture,
  removeSafeFsFixture,
  snapshot,
  expectUnsafe,
} = require('../../helpers/safe-fs-fixture');

let base;
let root;
let ws;
let outside;

beforeEach(() => {
  ({ base, root, ws, outside } = makeSafeFsFixture());
});

afterEach(() => {
  removeSafeFsFixture(base);
});

function seedTree(dir) {
  fs.mkdirSync(path.join(dir, 'sub', 'deeper'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'a.png'), 'a');
  fs.writeFileSync(path.join(dir, 'sub', 'b.png'), 'b');
  fs.writeFileSync(path.join(dir, 'sub', 'deeper', 'c.png'), 'c');
}

describe('workspaceTree', () => {
  it('lists every file and every directory, deepest directory first', () => {
    const dir = path.join(ws, 'screenshots', 'run1');
    seedTree(dir);
    const tree = workspaceTree(root, dir);
    expect(tree.files.map((f) => path.relative(dir, f)).sort()).toEqual(['a.png', 'sub/b.png', 'sub/deeper/c.png']);
    expect(tree.dirs.map((d) => path.relative(dir, d))).toEqual(['sub/deeper', 'sub', '']);
  });

  it('is null for an absent directory, creating nothing', () => {
    expect(workspaceTree(root, path.join(ws, 'screenshots', 'nope'))).toBeNull();
    expect(fs.existsSync(path.join(ws, 'screenshots'))).toBe(false);
  });

  it('with recursive: false lists only the top-level files and never a subdirectory', () => {
    const dir = path.join(ws, 'screenshots', 'run1');
    seedTree(dir);
    const tree = workspaceTree(root, dir, { recursive: false });
    expect(tree.files.map((f) => path.relative(dir, f))).toEqual(['a.png']);
    expect(tree.dirs).toEqual([dir]);
  });

  it('refuses a link anywhere in the tree', () => {
    const dir = path.join(ws, 'screenshots', 'run1');
    seedTree(dir);
    fs.symlinkSync(outside, path.join(dir, 'sub', 'escape'));
    expectUnsafe(() => workspaceTree(root, dir), 'symlink');
  });

  it('refuses a directory that is itself a link', () => {
    fs.mkdirSync(path.join(ws, 'screenshots'));
    fs.symlinkSync(outside, path.join(ws, 'screenshots', 'run1'));
    expectUnsafe(() => workspaceTree(root, path.join(ws, 'screenshots', 'run1')), 'symlink');
  });

  it('refuses a path that is a file, not a directory', () => {
    fs.mkdirSync(path.join(ws, 'results'));
    fs.writeFileSync(path.join(ws, 'results', 'x'), '{}');
    expectUnsafe(() => workspaceTree(root, path.join(ws, 'results', 'x')), 'not_directory');
  });

  it('refuses a directory outside the workspace', () => {
    expectUnsafe(() => workspaceTree(root, outside), 'escape');
  });
});

describe('removeWorkspaceTree', () => {
  it('removes the whole tree and returns true', () => {
    const dir = path.join(ws, 'screenshots', 'run1');
    seedTree(dir);
    expect(removeWorkspaceTree(root, dir)).toBe(true);
    expect(fs.existsSync(dir)).toBe(false);
    expect(fs.existsSync(path.join(ws, 'screenshots'))).toBe(true);
  });

  it('returns false for an absent directory', () => {
    expect(removeWorkspaceTree(root, path.join(ws, 'screenshots', 'run1'))).toBe(false);
  });

  it('with recursive: false removes the top-level files only, and leaves a directory still holding a subdirectory', () => {
    const dir = path.join(ws, 'screenshots', 'shared');
    seedTree(dir);
    expect(removeWorkspaceTree(root, dir, { recursive: false })).toBe(true);
    expect(fs.existsSync(path.join(dir, 'a.png'))).toBe(false);
    expect(fs.readFileSync(path.join(dir, 'sub', 'deeper', 'c.png'), 'utf8')).toBe('c');
  });

  it('a link anywhere deletes nothing at all, inside or outside', () => {
    const dir = path.join(ws, 'screenshots', 'run1');
    seedTree(dir);
    fs.writeFileSync(path.join(outside, 'keep.png'), 'outside');
    fs.symlinkSync(outside, path.join(dir, 'sub', 'escape'));
    const inside = snapshot(path.join(dir, 'sub', 'deeper'));
    const before = snapshot(outside);
    expectUnsafe(() => removeWorkspaceTree(root, dir), 'symlink');
    expect(snapshot(outside)).toEqual(before);
    expect(fs.readFileSync(path.join(dir, 'a.png'), 'utf8')).toBe('a');
    expect(snapshot(path.join(dir, 'sub', 'deeper'))).toEqual(inside);
  });

  it('a symlinked parent (screenshots -> outside) deletes nothing outside', () => {
    seedTree(path.join(outside, 'run1'));
    fs.symlinkSync(outside, path.join(ws, 'screenshots'));
    const before = snapshot(outside);
    expectUnsafe(() => removeWorkspaceTree(root, path.join(ws, 'screenshots', 'run1')), 'symlink');
    expect(snapshot(outside)).toEqual(before);
  });
});
