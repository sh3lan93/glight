'use strict';

const { substitute, substituteStep, substituteAssertion, UndefinedVariableError } = require('../../../src/run/variables');

const vars = { order_id: 'A-17', total: '9.50' };

describe('substitute', () => {
  test('replaces every reference', () => {
    expect(substitute('Order ${order_id} costs ${total} (${order_id})', vars)).toBe('Order A-17 costs 9.50 (A-17)');
  });

  test('text without references is untouched', () => {
    expect(substitute('plain $ {x} ${Bad} $', vars)).toBe('plain $ {x} ${Bad} $');
  });

  test('a name with no value throws a fatal error naming it', () => {
    expect.assertions(3);
    try {
      substitute('${ghost}', vars);
    } catch (err) {
      expect(err).toBeInstanceOf(UndefinedVariableError);
      expect(err.fatal).toBe(true);
      expect(err.message).toContain('"ghost"');
    }
  });

  test('a captured empty string is a value', () => {
    expect(substitute('[${a}]', { a: '' })).toBe('[]');
  });
});

describe('substituteStep', () => {
  test('substitutes value and target only', () => {
    const step = { id: 's', action: 'type', description: 'about ${order_id}', value: '${order_id}', target: 'Field ${total}', cold: true };
    expect(substituteStep(step, vars)).toEqual({ ...step, value: 'A-17', target: 'Field 9.50' });
  });

  test('a non-string value passes through', () => {
    expect(substituteStep({ id: 's', value: 500 }, vars).value).toBe(500);
  });

  test('does not mutate the scenario step', () => {
    const step = { id: 's', value: '${order_id}' };
    substituteStep(step, vars);
    expect(step.value).toBe('${order_id}');
  });
});

describe('substituteAssertion', () => {
  test('substitutes string fields but not the naming ones', () => {
    const a = {
      id: 'a_${order_id}', type: 'element_text', after_step: 's', description: 'shows ${order_id}', variable_name: 'order_id',
      element_description: 'Order', expected_value: '${order_id}', pattern: 'x${total}', expected_count: 3,
    };
    expect(substituteAssertion(a, vars)).toEqual({ ...a, expected_value: 'A-17', pattern: 'x9.50' });
  });
});

// `${env.NAME}` (#535): read from the injected environment, every value
// resolved recorded as a secret of the run.
const { UndefinedEnvError } = require('../../../src/run/variables');

describe('substitute: ${env.NAME}', () => {
  test('resolves from the env it is given and records the value as a secret', () => {
    const secrets = new Set();
    const env = { APP_PASS: 's3cret!', APP_USER: 'ada' };
    expect(substitute('${env.APP_USER}/${env.APP_PASS}', {}, { env, secrets })).toBe('ada/s3cret!');
    expect([...secrets].sort()).toEqual(['ada', 's3cret!']);
  });

  test('mixes with ${name} in one field', () => {
    const secrets = new Set();
    expect(substitute('${order_id}:${env.TOKEN}', vars, { env: { TOKEN: 't0k' }, secrets })).toBe('A-17:t0k');
    expect([...secrets]).toEqual(['t0k']);
  });

  test('a resolved value is not read again: an env value holding ${name} stays as it is', () => {
    expect(substitute('${env.X}', vars, { env: { X: '${order_id}' } })).toBe('${order_id}');
  });

  test.each([
    ['unset', {}],
    ['empty', { APP_PASS: '' }],
  ])('an %s variable throws a fatal error naming it, never a value', (_label, env) => {
    expect.assertions(5);
    const secrets = new Set();
    try {
      substitute('${env.OTHER} ${env.APP_PASS}', {}, { env: { OTHER: 'visible-value', ...env }, secrets });
    } catch (err) {
      expect(err).toBeInstanceOf(UndefinedEnvError);
      expect(err.fatal).toBe(true);
      expect(err.variable).toBe('APP_PASS');
      expect(err.message).toContain('APP_PASS');
      expect(err.message).not.toContain('visible-value');
    }
  });

  test('with no env given, an env reference has no value', () => {
    expect(() => substitute('${env.HOME}', {})).toThrow(UndefinedEnvError);
  });

  test('substituteStep and substituteAssertion read the env too', () => {
    const source = { env: { P: 'pw' }, secrets: new Set() };
    expect(substituteStep({ id: 's', action: 'type', value: '${env.P}' }, {}, source).value).toBe('pw');
    expect(substituteAssertion({ id: 'a', type: 'text_visible', after_step: 's', expected: 'hi ${env.P}' }, {}, source).expected)
      .toBe('hi pw');
  });
});
