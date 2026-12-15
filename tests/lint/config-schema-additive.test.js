'use strict';

// Structural guard: the config schema may only ever GROW (#372).
//
// config.json is committed in users' repos and edited by hand, by
// `glight config set` and by agents. Dropping a key, narrowing its type,
// removing an enum value (a `mode` or `engine`), adding a `required` key, or
// closing an object that accepts unknown keys would reject a config that loads
// today. The root is `additionalProperties: true` on purpose, so agents can
// persist keys the schema does not anticipate; flipping it to false is the
// "closed objects" check below.
//
// config-schema.test.js is a different guard: it checks that the schema, the
// placeholders, the scaffold and the setup guide agree with EACH OTHER, not
// that the schema still accepts what it accepted at 1.0.
//
// Baseline: tests/fixtures/config_schema_v1.json, a byte copy of the schema
// 1.0 freezes, minus the one 3.0 removal named in REMOVED_IN_3 below. The walker is tests/lint/schema-additive-walker.js, shared with
// the scenario and result guards.

const fs = require('fs');
const path = require('path');
const { walk, additiveViolations } = require('./schema-additive-walker');

const BASELINE = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'config_schema_v1.json'), 'utf8')
);
const CURRENT = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'schemas', 'config_schema.json'), 'utf8')
);

// The one property 3.0 removed on purpose: a workspace has no mode (#552, PRD
// #546). Dropping its declaration rejects nothing, since the root keeps
// `additionalProperties: true`, so a config that still has `mode` validates
// (checked below). Filtered from the dropped-node check only, and only this
// pointer. #553 deletes this allowance when it cuts config_schema_v3.json.
const REMOVED_IN_3 = ['mode'];
const ALLOWED_DROPS = new Set(REMOVED_IN_3.map((key) => `/properties/${key}`));

// config.json is INPUT: dropping a requirement only accepts more.
const raw = additiveViolations(BASELINE, CURRENT, { allowRequiredShrink: true });
const violations = {
  ...raw,
  'dropped nodes': raw['dropped nodes'].filter((pointer) => !ALLOWED_DROPS.has(pointer)),
};

describe('config schema is additive over v1', () => {
  it('has a non-trivial baseline to compare against', () => {
    expect(BASELINE.additionalProperties).toBe(true);
    expect(Object.keys(BASELINE.properties).length).toBeGreaterThan(10);
    expect([...walk(BASELINE, CURRENT)].length).toBeGreaterThan(20);
  });

  it.each(Object.keys(violations))('no %s', (check) => {
    expect(violations[check]).toEqual([]);
  });

  it('the 3.0 allowance names only properties the baseline has and the current schema dropped', () => {
    for (const key of REMOVED_IN_3) {
      expect({ key, inBaseline: Object.hasOwn(BASELINE.properties, key) }).toEqual({ key, inBaseline: true });
      expect({ key, inCurrent: Object.hasOwn(CURRENT.properties, key) }).toEqual({ key, inCurrent: false });
    }
    expect(raw['dropped nodes']).toEqual(expect.arrayContaining([...ALLOWED_DROPS]));
  });

  // #552: an old config that still has `mode` keeps validating.
  it('a config that still has "mode": "platform-aware" validates against the current schema', () => {
    const { createCliAjv } = require('../../src/schemas/cli-ajv');
    const validate = createCliAjv().compile(CURRENT);
    const old = { mode: 'platform-aware', project_name: 'Demo', environments: [], telemetry: { enabled: false } };
    expect({ valid: validate(old), errors: validate.errors }).toEqual({ valid: true, errors: null });
  });
});
