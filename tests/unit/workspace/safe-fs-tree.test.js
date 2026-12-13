'use strict';

// workspaceTree / removeWorkspaceTree (#537): a workspace directory vetted
// once into a listing, then exactly that listing removed, through the same
// checked walk as every other removal. A link anywhere in the tree refuses the
// listing, so nothing is deleted.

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

  it('with recursive: false lists only the top-level files, and not the directory while it holds a subdirectory', () => {
    const dir = path.join(ws, 'screenshots', 'run1');
    seedTree(dir);
    const tree = workspaceTree(root, dir, { recursive: false });
    expect(tree.files.map((f) => path.relative(dir, f))).toEqual(['a.png']);
    expect(tree.dirs).toEqual([]);
  });

  it('with recursive: false lists the directory itself when it holds no subdirectory', () => {
    const dir = path.join(ws, 'screenshots', 'run1');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'a.png'), 'a');
    expect(workspaceTree(root, dir, { recursive: false })).toEqual({ files: [path.join(dir, 'a.png')], dirs: [dir] });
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
  const removeDir = (dir, opts) => removeWorkspaceTree(root, workspaceTree(root, dir, opts));

  it('removes the whole listing and returns every path it removed', () => {
    const dir = path.join(ws, 'screenshots', 'run1');
    seedTree(dir);
    const tree = workspaceTree(root, dir);
    expect(removeWorkspaceTree(root, tree)).toEqual([...tree.files, ...tree.dirs]);
    expect(fs.existsSync(dir)).toBe(false);
    expect(fs.existsSync(path.join(ws, 'screenshots'))).toBe(true);
  });

  it('with a recursive: false listing removes the top-level files only, and keeps a directory still holding a subdirectory', () => {
    const dir = path.join(ws, 'screenshots', 'shared');
    seedTree(dir);
    expect(removeDir(dir, { recursive: false })).toEqual([path.join(dir, 'a.png')]);
    expect(fs.existsSync(path.join(dir, 'a.png'))).toBe(false);
    expect(fs.readFileSync(path.join(dir, 'sub', 'deeper', 'c.png'), 'utf8')).toBe('c');
  });

  it('keeps a listed directory that is not empty by removal time, and does not return it', () => {
    const dir = path.join(ws, 'screenshots', 'run1');
    seedTree(dir);
    const tree = workspaceTree(root, dir);
    fs.writeFileSync(path.join(dir, 'late.png'), 'late');
    const removed = removeWorkspaceTree(root, tree);
    expect(removed).not.toContain(dir);
    expect(removed).toContain(path.join(dir, 'sub'));
    expect(fs.readFileSync(path.join(dir, 'late.png'), 'utf8')).toBe('late');
  });

  it('a parent swapped for a link after the listing deletes nothing outside', () => {
    const dir = path.join(ws, 'screenshots', 'run1');
    seedTree(dir);
    const tree = workspaceTree(root, dir);
    fs.renameSync(path.join(ws, 'screenshots'), path.join(outside, 'screenshots'));
    fs.symlinkSync(path.join(outside, 'screenshots'), path.join(ws, 'screenshots'));
    const before = snapshot(outside);
    expectUnsafe(() => removeWorkspaceTree(root, tree), 'symlink');
    expect(snapshot(outside)).toEqual(before);
  });
});
