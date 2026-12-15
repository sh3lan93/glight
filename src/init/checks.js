'use strict';

// The check builders `glight doctor` reports with (#489, #552): the 1.x
// leftover checks (src/migrate/leftovers.js) and doctor's own stale-config
// check (src/init/doctor.js) both build through them, so every check has one
// shape.
//
// Every check is `{ name, status, message, found, fix }`: `status` is `pass`
// or `warn`, `found` lists what was found (empty on `pass`), and `fix` is what
// the user does about it (null on `pass`). A check never fails the verb.

function pass(name, message) {
  return { name, status: 'pass', message, found: [], fix: null };
}

function warn(name, message, found, fix) {
  return { name, status: 'warn', message, found, fix };
}

module.exports = { pass, warn };
