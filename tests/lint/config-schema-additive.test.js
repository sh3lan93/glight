'use strict';

// Structural guard: the config schema may only ever GROW (#372).
//
// config.json is committed in users' repos and edited by hand, by
// `glight config set` and by agents. Dropping a key, narrowing its type,
// removing an enum value (an `engine`), adding a `required` key, or closing an
// object that accepts unknown keys would reject a config that loads today. The
// root is `additionalProperties: true` on purpose, so agents can persist keys
// the schema does not anticipate; flipping it to false is the "closed objects"
// check below.
//
// config-schema.test.js is a different guard: it checks that the schema, the
// placeholders, the scaffold and the setup guide agree with EACH OTHER, not
// that the schema still accepts what it accepted at the freeze point.
//
// One baseline, checked (#372, #553):
//  - tests/fixtures/config_schema_v3.json — the 3.0 baseline: a byte copy of
//    the schema as 3.0 freezes it, and the only one compared against. Keys
//    added from here on may only grow it.
//
// The 1.0 baseline, tests/fixtures/config_schema_v1.json, stays on disk but
// left the comparison in 3.0, because 3.0 removed keys it declares: `mode`
// (#552) and the keys only the platform-aware guides read, `platform`,
// `build_command`, `automation_extras` and their `knowledge.*` twins (#553).
// The root and `knowledge` accept unknown keys, so a 2.x config that still
// carries them keeps validating; the behavioural test below holds that, and
// `glight doctor` warns about them (src/config/stale-keys.js).
//
// The walker is tests/lint/schema-additive-walker.js, shared with the
// scenario and result guards.

const fs = require('fs');
const path = require('path');
const { walk, additiveViolations } = require('./schema-additive-walker');

const BASELINE = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'config_schema_v3.json'), 'utf8')
);
const CURRENT = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'schemas', 'config_schema.json'), 'utf8')
);

// config.json is INPUT: dropping a requirement only accepts more.
const violations = additiveViolations(BASELINE, CURRENT, { allowRequiredShrink: true });

describe('config schema is additive over the 3.0 baseline', () => {
  it('has a non-trivial baseline to compare against', () => {
    expect(BASELINE.additionalProperties).toBe(true);
    expect(Object.keys(BASELINE.properties).length).toBeGreaterThan(10);
    expect([...walk(BASELINE, CURRENT)].length).toBeGreaterThan(20);
  });

  it.each(Object.keys(violations))('no %s', (check) => {
    expect(violations[check]).toEqual([]);
  });

  // #552, #553: an old config that still has the keys 3.0 removed keeps
  // validating.
  it('a 2.x config with the keys 3.0 removed validates against the current schema', () => {
    const { createCliAjv } = require('../../src/schemas/cli-ajv');
    const validate = createCliAjv().compile(CURRENT);
    const old = {
      mode: 'platform-aware',
      platform: 'android',
      build_command: './gradlew assembleDebug',
      automation_extras: 'Espresso idling resources',
      project_name: 'Demo',
      environments: [],
      telemetry: { enabled: false },
      knowledge: { build_command: './gradlew assembleDebug', automation_extras: 'none', architecture: 'MVVM' },
    };
    expect({ valid: validate(old), errors: validate.errors }).toEqual({ valid: true, errors: null });
  });
});
