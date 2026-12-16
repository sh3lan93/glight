'use strict';

// A workspace folder of `*.json` files, read as every workspace read is: the
// folder through safeDir, so a linked or non-directory one is refused with
// its typed kind and a missing one holds no file; then its top-level `*.json`
// names, sorted (jsonFileNames). `glight subscenario list` (#453) reads
// `subscenarios/` this way, and `glight suite` with no path (#587) reads
// `scenarios/`.

const { safeDir } = require('./safe-fs');
const { isTypedRefusal } = require('../output/typed-refusal');
const { typedFail } = require('../output/typed-fail');
const { jsonFileNames } = require('../util/json-file-names');

// Returns `{ names }` (file names, not paths) or `{ failure: { envelope,
// exitKind } }` when the folder is refused.
function workspaceJsonFiles(projectRoot, dir) {
  let real;
  try {
    real = safeDir(projectRoot, dir, { missingOk: true });
  } catch (err) {
    if (isTypedRefusal(err)) return { failure: typedFail(err) };
    throw err;
  }
  return { names: real === null ? [] : jsonFileNames(dir) };
}

module.exports = { workspaceJsonFiles };
