'use strict';

// declaredNames (#448): the one reading of a subscenario's declaration blocks.

const { declaredNames } = require('../../../src/scenario/variables');

describe('declaredNames', () => {
  test('a name like __proto__ is an own key of types, not the prototype', () => {
    const { types, readable } = declaredNames({
      inputs: JSON.parse('{"__proto__": {"type": "string"}}'),
      variables: { constructor: { type: 'integer' } },
    });
    expect(Object.getPrototypeOf(types)).toBe(Object.prototype);
    expect(Object.entries(types)).toEqual([['__proto__', 'string'], ['constructor', 'integer']]);
    expect(readable).toEqual(['__proto__', 'constructor']);
  });
});

// `${env.NAME}` (#535): the environment reference, defined beside
// VARIABLE_REFERENCE so validate and glight run read one syntax.
const { ENV_REFERENCE, envReferences, isEnvName, malformedEnvReferences, variableReferences } = require('../../../src/scenario/variables');

describe('envReferences', () => {
  test('lists every well-formed ${env.NAME}, in order, POSIX names of any case', () => {
    expect(envReferences('${env.USER}:${env.app_PASS_2} and ${env._X}')).toEqual(['USER', 'app_PASS_2', '_X']);
  });

  test('a text with no env reference lists none', () => {
    expect(envReferences('plain ${name} ${ENV.X} $env.X')).toEqual([]);
  });

  test('ENV_REFERENCE is global and matches only the well-formed shape', () => {
    expect(ENV_REFERENCE.flags).toContain('g');
    expect('${env.1X}'.match(ENV_REFERENCE)).toBeNull();
  });

  test('an env reference is not a variable reference, and the other way round', () => {
    expect(variableReferences('${env.pass}')).toEqual([]);
    expect(envReferences('${pass}')).toEqual([]);
  });
});

describe('malformedEnvReferences', () => {
  test.each([
    ['${env.}'],
    ['${env.1X}'],
    ['${env.A-B}'],
    ['${env.PASS'],
    ['${env.A B}'],
    ['x ${env.OK} y ${env.}'],
  ])('flags %s', (text) => {
    expect(malformedEnvReferences(text).length).toBeGreaterThan(0);
  });

  test('names the malformed text itself', () => {
    expect(malformedEnvReferences('a ${env.A-B} b ${env.GOOD}')).toEqual(['${env.A-B}']);
  });

  test.each([['${env.OK}'], ['${ENV.X}'], ['${envX}'], ['env.X'], ['${name}'], ['']])('leaves %s alone', (text) => {
    expect(malformedEnvReferences(text)).toEqual([]);
  });
});

// `glight type --env NAME` takes the names `${env.NAME}` reads (#535).
describe('isEnvName', () => {
  test.each(['A', 'APP_PASSWORD', '_x', 'a1', 'Mixed_Case_9'])('%p is a name', (name) => {
    expect(isEnvName(name)).toBe(true);
    expect(envReferences(`\${env.${name}}`)).toEqual([name]);
  });

  test.each(['', '1A', 'A-B', 'A B', 'a.b', '${env.A}', 'A\n', undefined, null, 7])('%p is not', (name) => {
    expect(isEnvName(name)).toBe(false);
  });
});
