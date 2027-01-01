'use strict';

const { guideSource } = require('../helpers/guide-sources');
const { allHostsStaleNotice } = require('./stale-notice-fixture');

const TOPICS = ['generate', 'execute', 'setup', 'repair'];

// Spelled out, so a new topic fails here until this guard covers it.
it('covers every guide topic', () => {
  expect(TOPICS).toEqual(Object.keys(require('../../src/guide/emitter').TOPICS));
});

// Banned-word style mirrors tests/lint/agnostic-no-platform-words.test.js:
// case-insensitive, word-boundary anchored. A guide an agent reads (one
// `<topic>.md` per topic, #555, #552) names no OS and no OS-specific tooling — per-OS facts resolve at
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

describe('guide emitter — guide sources name no OS', () => {
  for (const topic of TOPICS) {
    const { name, emit } = guideSource(topic);

    it(`${topic} has one source, ${topic}.md`, () => {
      expect(name).toBe(`${topic}.md`);
    });

    it(`${name} contains no OS words`, () => {
      expect(violations(emit())).toEqual([]);
    });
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
