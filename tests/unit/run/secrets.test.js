'use strict';

// makeRedactor (#535): the one value-based redactor over a run's secrets.

const { makeRedactor, MASK } = require('../../../src/run/secrets');

describe('makeRedactor', () => {
  test('the mask is ***', () => {
    expect(MASK).toBe('***');
  });

  test('redactString masks every occurrence of every secret', () => {
    const { redactString } = makeRedactor(new Set(['pw1', 'tok']));
    expect(redactString('a pw1 b tok c pw1')).toBe('a *** b *** c ***');
  });

  test('the longest secret is masked first, so a shorter one inside it leaves nothing behind', () => {
    const { redactString } = makeRedactor(new Set(['abc', 'abcdef']));
    expect(redactString('xabcdefx abc')).toBe('x***x ***');
  });

  test('a secret holding regex characters is matched literally', () => {
    const { redactString } = makeRedactor(new Set(['a.b*(c)$']));
    expect(redactString('see a.b*(c)$ and axb')).toBe('see *** and axb');
  });

  test('redactDeep masks strings anywhere in nested objects and arrays, keys untouched', () => {
    const { redactDeep } = makeRedactor(new Set(['s3cret']));
    const doc = {
      s3cret_key: 'kept key',
      steps: [{ error_message: 'no element "s3cret"', n: 3, ok: true, none: null }],
      nested: { deeper: ['x', 's3cret', { v: 'pre s3cret post' }] },
    };
    expect(redactDeep(doc)).toEqual({
      s3cret_key: 'kept key',
      steps: [{ error_message: 'no element "***"', n: 3, ok: true, none: null }],
      nested: { deeper: ['x', '***', { v: 'pre *** post' }] },
    });
  });

  test('redactDeep returns a copy and never mutates its input', () => {
    const { redactDeep } = makeRedactor(new Set(['pw']));
    const doc = { a: ['pw'], b: { c: 'pw' } };
    const out = redactDeep(doc);
    expect(doc).toEqual({ a: ['pw'], b: { c: 'pw' } });
    expect(out).not.toBe(doc);
    expect(out.a).not.toBe(doc.a);
  });

  test('non-strings pass through as they are', () => {
    const { redactDeep, redactString } = makeRedactor(new Set(['1']));
    expect(redactDeep(1)).toBe(1);
    expect(redactDeep(null)).toBeNull();
    expect(redactDeep(undefined)).toBeUndefined();
    expect(redactDeep(true)).toBe(true);
    expect(redactString(undefined)).toBeUndefined();
  });

  test('with no secrets, nothing changes', () => {
    const { redactDeep, redactString } = makeRedactor(new Set());
    const doc = { a: 'text' };
    expect(redactDeep(doc)).toEqual(doc);
    expect(redactString('text')).toBe('text');
  });

  test('reads the live set: a secret added after makeRedactor is masked', () => {
    const secrets = new Set();
    const { redactString } = makeRedactor(secrets);
    expect(redactString('late')).toBe('late');
    secrets.add('late');
    expect(redactString('late')).toBe('***');
  });

  test('an empty-string secret is never matched', () => {
    const { redactString } = makeRedactor(new Set(['']));
    expect(redactString('abc')).toBe('abc');
  });
});
