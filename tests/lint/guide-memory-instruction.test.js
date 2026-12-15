'use strict';

const { guideSources } = require('../helpers/guide-sources');

const TOPICS = ['execute', 'generate'];

// Slice 2 teaches the agent WHEN to use memory, in the PULLED guide bodies
// (never ambient). Assert the instruction is present and mentions the verbs.
describe('guide emitter — memory instruction present', () => {
  for (const topic of TOPICS) {
    for (const { name, emit } of guideSources(topic)) {
      it(`${name} instructs reading + writing memory`, () => {
        const out = emit();
        expect(out).toContain('glight memory show');
        expect(out).toContain('glight memory add');
      });
    }
  }
});
