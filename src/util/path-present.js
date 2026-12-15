'use strict';

const realFs = require('fs');

// lstat errors that mean "nothing is there": no entry, or a path component
// that is not a directory. Anything else (EACCES, EPERM, ...) is a real fault
// and is thrown, so an unreadable directory never reads as "absent".
const ABSENT_CODES = new Set(['ENOENT', 'ENOTDIR']);

// Whether anything sits at `p`, a symlink (dangling or not) included: the link
// itself is checked, never followed (existsSync would call a dangling link
// absent). `fs` is injectable for callers whose own fs is (migrate).
function pathPresent(p, fs = realFs) {
  try {
    fs.lstatSync(p);
    return true;
  } catch (err) {
    if (err && ABSENT_CODES.has(err.code)) return false;
    throw err;
  }
}

module.exports = { pathPresent };
