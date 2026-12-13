'use strict';

const pad = (n) => String(n).padStart(2, '0');

// `run_YYYYMMDD_HHMMSS`, the format the execute guide and `result` verbs use.
// UTC so two CI machines agree on what a given instant is called.
function makeRunId(date) {
  return (
    `run_${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `_${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}`
  );
}

// The UTC instant a run id names, or null when `id` is not one makeRunId
// writes. The pattern only splits the digits out; what makes an id valid is
// that makeRunId gives it back from the parsed instant, so the format is
// defined once, above, and a date that does not exist (month 13, Feb 30) or a
// shape makeRunId never writes is refused. Results retention (#537) orders a
// scenario's runs by it.
function parseRunId(id) {
  if (typeof id !== 'string') return null;
  const m = /^run_(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})$/.exec(id);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number);
  const date = new Date(Date.UTC(y, mo - 1, d, h, mi, s));
  return makeRunId(date) === id ? date : null;
}

// The first id from `date` on, a second at a time, that `isTaken` does not
// refuse: `glight suite` (#438) mints one per scenario, and two scenarios that
// start in the same second, or a result file already named for that second,
// must never share an id (a second run under an id merges into the first).
function nextFreeRunId(date, isTaken) {
  let at = date.getTime();
  let id = makeRunId(new Date(at));
  while (isTaken(id)) {
    at += 1000;
    id = makeRunId(new Date(at));
  }
  return id;
}

module.exports = { makeRunId, parseRunId, nextFreeRunId };
