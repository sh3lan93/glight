'use strict';

// Where a document reads `${env.NAME}` (#535): every field that reads `${name}`
// (step value/target, at any depth and in preconditions, assertion string
// fields, a call's `with` values), checked for malformed references and listed
// by name.

const { envReadTexts, malformedEnvErrors, envNamesRead } = require('../../../src/scenario/references');

const doc = {
  preconditions: { device_actions: [{ action: 'type', value: 'pre ${env.PRE}' }] },
  steps: [
    { id: 's1', action: 'tap', target: '${env.TARGET}', description: '${env.NOT_READ}' },
    {
      id: 'c', action: 'run_scenario', subscenario: 'login', with: { password: '${env.PASS}', n: 3 },
      sub_steps: [{ id: 'c.t', action: 'type', value: '${env.INNER}' }],
    },
  ],
  assertions: [
    { id: 'a', after_step: 's1', type: 'element_text', description: '${env.NOT_READ}', expected_value: '${env.EXPECTED}' },
  ],
};

describe('envReadTexts', () => {
  test('lists each string field that reads variables, with its path', () => {
    expect(envReadTexts(doc).map(({ path }) => path)).toEqual([
      'steps[0].target',
      'steps[1].with.password',
      'steps[1].sub_steps[0].value',
      'preconditions.device_actions[0].value',
      'assertions[0].expected_value',
    ]);
  });

  test('tolerates a malformed document', () => {
    expect(envReadTexts({})).toEqual([]);
    expect(envReadTexts({ steps: 'x', assertions: [null], preconditions: { device_actions: [null] } })).toEqual([]);
  });
});

describe('envNamesRead', () => {
  test('every name, sorted and once', () => {
    expect(envNamesRead({ ...doc, steps: [...doc.steps, { id: 'again', action: 'tap', target: '${env.PASS}' }] }))
      .toEqual(['EXPECTED', 'INNER', 'PASS', 'PRE', 'TARGET']);
  });
});

describe('malformedEnvErrors', () => {
  test('none for well-formed references', () => {
    expect(malformedEnvErrors(doc)).toEqual([]);
  });

  test('one sentence per malformed reference, naming its path and text', () => {
    const errors = malformedEnvErrors({
      steps: [{ id: 's', action: 'tap', target: '${env.A-B}', with: { p: '${env.}' } }],
      assertions: [{ id: 'a', after_step: 's', type: 'element_text', expected_value: 'x ${env.1X}' }],
    });
    expect(errors).toHaveLength(3);
    expect(errors[0]).toMatch(/^steps\[0\]\.target: "\$\{env\.A-B\}" is not a valid environment reference/);
    expect(errors[1]).toMatch(/^steps\[0\]\.with\.p: "\$\{env\.\}"/);
    expect(errors[2]).toMatch(/^assertions\[0\]\.expected_value: "\$\{env\.1X\}"/);
  });

  test('a field that does not read variables is not checked', () => {
    expect(malformedEnvErrors({ steps: [{ id: 's', action: 'tap', description: '${env.}' }] })).toEqual([]);
  });
});

describe('subscenario input defaults', () => {
  // A default is substituted like a `with` value when a call leaves its input
  // unset (src/run/tree.js childScope), so it reads `${env.NAME}` too.
  const sub = {
    subscenario_id: 'login',
    inputs: {
      password: { type: 'string', default: '${env.SUB_PASS}' },
      user: { type: 'string', default: 'plain' },
      retries: { type: 'integer', default: 2 },
      bad: { type: 'string', default: '${env.1bad}' },
    },
    steps: [],
  };

  test("a subscenario's own defaults are listed and checked", () => {
    expect(envReadTexts(sub).map(({ path }) => path)).toEqual([
      'inputs.password.default', 'inputs.user.default', 'inputs.bad.default',
    ]);
    expect(envNamesRead(sub)).toEqual(['SUB_PASS']);
    expect(malformedEnvErrors(sub)).toEqual([
      expect.stringMatching(/^inputs\.bad\.default: "\$\{env\.1bad\}" is not a valid environment reference/),
    ]);
  });

  test("an expanded call reads the defaults it leaves unset, never one its with overrides", () => {
    const expanded = {
      steps: [{
        id: 'c', action: 'run_scenario', subscenario: 'login', with: { user: '${env.GIVEN}', bad: 'x' },
        expansion: { subscenario_id: 'login', inputs: sub.inputs, outputs: {}, types: {} },
      }],
    };
    expect(envReadTexts(expanded)).toEqual([
      { path: 'steps[0].expansion.inputs.password.default', text: '${env.SUB_PASS}' },
      { path: 'steps[0].with.user', text: '${env.GIVEN}' },
      { path: 'steps[0].with.bad', text: 'x' },
    ]);
    expect(envNamesRead(expanded)).toEqual(['GIVEN', 'SUB_PASS']);
  });
});
