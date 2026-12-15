'use strict';

// The semantic actions are declared once, in src/device/semantic-press
// (ACTION_METHOD); the catalog, the guide emitter and the agnostic guides must
// name the same set (#378).

const { ACTION_METHOD, SEMANTIC_ACTIONS } = require('../../src/device/semantic-press');
const { actionsByResolution } = require('../../src/device/action-catalog');
const emitter = require('../../src/guide/emitter');
const { guideSources } = require('../helpers/guide-sources');

// Every guide source an agent can be handed: one file per topic (#555, #552).
const guides = ['execute', 'generate'].flatMap((topic) => guideSources(topic));
const sorted = (actions) => [...actions].sort();

describe('semantic actions agree', () => {
  test('there are some (the guard is not vacuous)', () => {
    expect(SEMANTIC_ACTIONS).toContain('press_back');
  });

  test('ACTION_METHOD and the catalog declare the same set', () => {
    expect(sorted(Object.keys(ACTION_METHOD))).toEqual(sorted(actionsByResolution('semantic')));
  });

  test('the guide emitter lists the same set', () => {
    expect(sorted(emitter.SEMANTIC_ACTIONS)).toEqual(sorted(actionsByResolution('semantic')));
  });

  test('both execute and generate have a source', () => {
    expect(guides).toHaveLength(2);
  });

  describe.each(guides)('$name', ({ text: guide }) => {
    test.each(SEMANTIC_ACTIONS)('names %s', (action) => {
      expect(guide).toMatch(new RegExp(`\\b${action}\\b`));
    });
  });
});
