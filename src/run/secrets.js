'use strict';

// Masking a run's secrets (#535). Every value `${env.NAME}` resolves to during
// a run is added to the run's secret set (src/run/variables.js substitute);
// this is the one redactor over that set. It is value-based: it masks each
// occurrence of a secret in any string, so it follows the value wherever it
// went (into a subscenario through `with`, a captured variable, an engine
// error message) without tracking where it came from. Applied where the run
// writes: the result file (src/result/store.js, at its one write) and the
// `glight run` envelope (src/run/handle.js).

const { MASK } = require('../util/mask');

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// `secrets` is a Set of strings, read live: a value added after the redactor
// was made is masked from then on, since the set grows as the run resolves
// references. Returns { redactString, redactDeep }: redactString(s) masks a
// string (anything else passes through); redactDeep(value) a copy of `value`
// with every string in it masked, at any depth in arrays and plain objects
// (keys are left as they are), or `value` itself while there is no secret.
// Neither mutates what it is given. The longest secret is masked first, so one
// that contains another leaves no part behind.
function makeRedactor(secrets) {
  const pattern = () => {
    const values = [...secrets].filter((s) => typeof s === 'string' && s.length > 0);
    if (values.length === 0) return null;
    values.sort((a, b) => b.length - a.length);
    return new RegExp(values.map(escapeRegExp).join('|'), 'g');
  };

  const redactString = (s) => {
    if (typeof s !== 'string') return s;
    const re = pattern();
    return re ? s.replace(re, MASK) : s;
  };

  const redactDeep = (value) => {
    const re = pattern();
    if (!re) return value;
    const walk = (v) => {
      if (typeof v === 'string') return v.replace(re, MASK);
      if (Array.isArray(v)) return v.map(walk);
      if (v && typeof v === 'object') {
        return Object.fromEntries(Object.entries(v).map(([k, inner]) => [k, walk(inner)]));
      }
      return v;
    };
    return walk(value);
  };

  return { redactString, redactDeep };
}

module.exports = { makeRedactor, MASK };
