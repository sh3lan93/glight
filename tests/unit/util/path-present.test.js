'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const { pathPresent } = require('../../../src/util/path-present');

describe('pathPresent', () => {
  let root;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-present-'));
  });

  test('a file and a directory are present', () => {
    fs.writeFileSync(path.join(root, 'f'), '');
    fs.mkdirSync(path.join(root, 'd'));
    expect(pathPresent(path.join(root, 'f'))).toBe(true);
    expect(pathPresent(path.join(root, 'd'))).toBe(true);
  });

  test('a dangling symlink is present (the link is checked, not followed)', () => {
    fs.symlinkSync(path.join(root, 'nowhere'), path.join(root, 'link'));
    expect(pathPresent(path.join(root, 'link'))).toBe(true);
  });

  test('a missing path is absent', () => {
    expect(pathPresent(path.join(root, 'missing'))).toBe(false);
  });

  test('a path under a file (ENOTDIR) is absent', () => {
    fs.writeFileSync(path.join(root, 'f'), '');
    expect(pathPresent(path.join(root, 'f', 'child'))).toBe(false);
  });

  test('uses the fs it is given', () => {
    const calls = [];
    const fakeFs = { lstatSync: (p) => { calls.push(p); return {}; } };
    expect(pathPresent('/nowhere/at/all', fakeFs)).toBe(true);
    expect(calls).toEqual(['/nowhere/at/all']);
  });

  test('any other lstat error is thrown', () => {
    const spy = jest.spyOn(fs, 'lstatSync').mockImplementation(() => {
      throw Object.assign(new Error('denied'), { code: 'EACCES' });
    });
    try {
      expect(() => pathPresent(path.join(root, 'x'))).toThrow('denied');
    } finally {
      spy.mockRestore();
    }
  });
});
