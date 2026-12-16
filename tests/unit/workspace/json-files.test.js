'use strict';

// workspaceJsonFiles (#587): the one read of a workspace folder of *.json
// files that `subscenario list` and the no-path suite share.

const fs = require('fs');
const os = require('os');
const path = require('path');

const { workspaceJsonFiles } = require('../../../src/workspace/json-files');

let root;
let dir;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-json-files-'));
  fs.mkdirSync(path.join(root, '.glight'));
  fs.writeFileSync(path.join(root, '.glight', 'config.json'), '{}');
  dir = path.join(root, '.glight', 'things');
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

test('a missing folder holds no file', () => {
  expect(workspaceJsonFiles(root, dir)).toEqual({ names: [] });
});

test('a folder gives its top-level *.json names, sorted', () => {
  fs.mkdirSync(path.join(dir, 'nested'), { recursive: true });
  for (const name of ['b.json', 'a.json', 'notes.txt', 'nested/c.json']) fs.writeFileSync(path.join(dir, name), '{}');
  expect(workspaceJsonFiles(root, dir)).toEqual({ names: ['a.json', 'b.json'] });
});

test.each([
  ['a linked folder', () => {
    fs.mkdirSync(path.join(root, 'elsewhere'));
    fs.symlinkSync(path.join(root, 'elsewhere'), dir);
  }],
  ['a file in place of the folder', () => fs.writeFileSync(dir, '')],
])('%s is a typed refusal', (_, arrange) => {
  arrange();
  const r = workspaceJsonFiles(root, dir);
  expect(r.names).toBeUndefined();
  expect(r.failure.envelope.ok).toBe(false);
  expect(r.failure.exitKind).toBe(r.failure.envelope.error.kind);
});
