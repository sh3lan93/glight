'use strict';

// The one retention rule (#537): of a set of things a run left behind, keep the
// `keep` most recent and hand back the rest to delete. Two callers share it, so
// the rule is stated once, and each says what "recent" is: the run-trace prune
// (./trace.js, one set: every run-*.ndjson, by mtime) and results retention
// (../result/retention.js, one set per scenario, by the start time the run id
// names).
//
// The run being finalized is never deleted. The trace prune excludes it and
// has it hold one of the kept slots (`reserved`, the slots it holds); results
// retention ranks it with the rest by its start time and filters it out of
// what comes back.
//
// Best-effort throughout: a file that raced away reads as the oldest, and a
// removal that fails is skipped, never thrown. Retention must never be the
// reason a finalize fails.

const realFs = require('fs');

// The entries beyond the `keep - reserved` newest, newest first. Each entry
// carries `at`, its time in ms (bigger is newer); anything else on it is the
// caller's. A stable sort, so equal times keep the caller's order.
function selectStale(entries, { keep, reserved = 0 }) {
  return [...entries].sort((a, b) => b.at - a.at).slice(Math.max(0, keep - reserved));
}

// The mtime of `file` in ms, or 0 when it cannot be read (raced with another
// process: treat it as the oldest).
function mtimeOf(file, fs = realFs) {
  try {
    return fs.statSync(file).mtimeMs;
  } catch (_) {
    return 0;
  }
}

// `remove(item)` for each item; how many did not throw. A throw is a raced or
// already-gone item, skipped.
function removeEach(items, remove) {
  let removed = 0;
  for (const item of items) {
    try {
      remove(item);
      removed += 1;
    } catch (_) {
      /* raced, or already gone */
    }
  }
  return removed;
}

module.exports = { selectStale, mtimeOf, removeEach };
