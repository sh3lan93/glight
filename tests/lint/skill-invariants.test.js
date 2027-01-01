'use strict';

const fs = require('fs');
const path = require('path');

const { guideSource } = require('../helpers/guide-sources');

const CONTENT_DIR = path.resolve(__dirname, '../../src/guide/content');
const TOPICS = ['generate', 'execute', 'setup', 'repair'];

// Spelled out, so a new topic fails here until this guard covers it.
it('covers every guide topic', () => {
  expect(TOPICS).toEqual(Object.keys(require('../../src/guide/emitter').TOPICS));
});

// Anchor phrases that MUST appear verbatim in both the invariants snippet and
// the matching guide content (drift guard): if the discipline is removed from
// the guide, the anchor disappears and this test fails.
const ANCHORS = {
  generate: 'do NOT plan or suggest steps',
  execute: 'exactly as written',
  setup: 'Inspect real project files',
  repair: 'weaken a check to make it pass',
};

// OS names forbidden in invariants so one snippet is safe for agnostic installs.
const OS_WORDS = /\b(android|ios|iphone|ipad|xcode|gradle|adb|simulator|emulator|swift|kotlin)\b/i;

describe('skill invariants snippets', () => {
  for (const topic of TOPICS) {
    const file = path.join(CONTENT_DIR, `${topic}.invariants.md`);

    it(`${topic}.invariants.md exists and is non-empty`, () => {
      expect(fs.existsSync(file)).toBe(true);
      expect(fs.readFileSync(file, 'utf8').trim().length).toBeGreaterThan(0);
    });

    it(`${topic}.invariants.md has no {{ placeholder, no mobile_ tool, no OS name`, () => {
      const body = fs.readFileSync(file, 'utf8');
      expect(body).not.toContain('{{');
      expect(body).not.toMatch(/\bmobile_[a-z_]+/);
      expect(body).not.toMatch(OS_WORDS);
    });

    it(`${topic}.invariants.md anchor also appears in the guide source`, () => {
      const snippet = fs.readFileSync(file, 'utf8');
      const anchor = ANCHORS[topic];
      expect(snippet).toContain(anchor);
      const { name, text } = guideSource(topic);
      expect(name).toBe(`${topic}.md`);
      expect({ name, has: text.includes(anchor) }).toEqual({ name, has: true });
    });
  }
});

// #549: one execute guide for every project, so the execute invariants no
// longer make the semantic actions conditional on a mode, and the skill that
// inlines them carries the unconditional wording.
describe('execute invariants name no mode', () => {
  const { renderSkill } = require('../../src/init/skill-renderer');
  const { SEMANTIC_ACTIONS } = require('../../src/device/semantic-press');
  const body = fs.readFileSync(path.join(CONTENT_DIR, 'execute.invariants.md'), 'utf8');
  const line = body.split('\n').find((l) => l.includes('semantic actions'));

  it('carries no mode wording', () => {
    expect(body).not.toMatch(/platform-(agnostic|aware)/);
  });

  it('tells the agent to use every semantic action, unconditionally', () => {
    expect(line).toBeDefined();
    for (const action of SEMANTIC_ACTIONS) expect(line).toContain(`\`${action}\``);
    expect(line).not.toMatch(/\bin [a-z-]+ projects\b/);
  });

  it('is what the rendered execute skill inlines', () => {
    const skill = renderSkill('execute').content;
    expect(skill).toContain(line);
    expect(skill).not.toMatch(/platform-(agnostic|aware)/);
  });
});
