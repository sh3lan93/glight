'use strict';

const { guideSources } = require('../helpers/guide-sources');
const { allHostsStaleNotice } = require('./stale-notice-fixture');

const TOPICS = ['generate', 'execute', 'setup'];

// Banned-word style mirrors tests/lint/agnostic-no-platform-words.test.js:
// case-insensitive, word-boundary anchored. A guide an agnostic agent reads
// (the agnostic variant, or the single `<topic>.md` that replaces the pair,
// #555) names no OS and no OS-specific tooling — per-OS facts resolve at
// runtime via the semantic actions, not in the guide prose. Framework and
// tool names (Flutter, React Native, Kotlin, Compose, Xcode) are not OS
// words and are allowed (#555).
const FORBIDDEN = [
  /\bAndroid\b/i,
  /\biOS\b/i,
  /\badb\b/i,
  /\bxcrun\b/i,
  /\bsimulator\b/i,
  /\bemulator\b/i,
  /\bresource[ -]?id\b/i,
];

const violations = (text) => FORBIDDEN.filter((p) => p.test(text)).map((p) => p.toString());

describe('the OS-word matcher', () => {
  it('flags an OS name', () => {
    expect(violations('Tap the button on Android.')).toEqual(['/\\bAndroid\\b/i']);
  });

  it('allows a framework name', () => {
    expect(violations('A Flutter app built with React Native, Kotlin, Compose or Xcode.')).toEqual([]);
  });
});

describe('guide emitter — non-aware guide sources name no OS', () => {
  for (const topic of TOPICS) {
    const sources = guideSources(topic).filter((s) => s.variant !== 'aware');

    it(`${topic} has a non-aware source`, () => {
      expect(sources).toHaveLength(1);
    });

    for (const { name, emit } of sources) {
      it(`${name} contains no OS words`, () => {
        expect(violations(emit())).toEqual([]);
      });
    }
  }
});

// #144: `glight guide` prepends a stale-integration notice to EVERY guide, in
// either mode, so it is held to the agnostic standard too.
describe('stale-integration notice names no OS', () => {
  it('the all-hosts-stale notice contains no OS/platform words', () => {
    const out = allHostsStaleNotice();
    expect(out.length).toBeGreaterThan(0);
    expect(violations(out)).toEqual([]);
  });
});
