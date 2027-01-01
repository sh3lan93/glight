'use strict';

const os = require('os');
const fs = require('fs');
const path = require('path');

const { buildPromptHandlers, PROMPT_TOPICS } = require('../../../src/mcp/prompts');

// A fake emitGuide records the (topic, opts) it was called with and returns a
// deterministic, topic-stamped string so tests can assert the guide content is
// what flows into the prompt message.
function fakeEmitGuide(calls) {
  return (topic, opts = {}) => {
    calls.push({ topic, opts });
    return `GUIDE<${topic}>`;
  };
}

function tmpRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'glight-prompts-'));
}

describe('buildPromptHandlers', () => {
  describe('listPrompts', () => {
    test('exposes exactly the four workflow topics', () => {
      const { listPrompts } = buildPromptHandlers({
        projectRoot: tmpRoot(),
        emitGuide: fakeEmitGuide([]),
      });
      const prompts = listPrompts();
      expect(prompts.map((p) => p.name).sort()).toEqual(
        ['execute', 'generate', 'repair', 'setup'].sort()
      );
      expect([...PROMPT_TOPICS].sort()).toEqual(['execute', 'generate', 'repair', 'setup'].sort());
    });

    test('each prompt has a non-empty description and empty arguments', () => {
      const { listPrompts } = buildPromptHandlers({
        projectRoot: tmpRoot(),
        emitGuide: fakeEmitGuide([]),
      });
      for (const p of listPrompts()) {
        expect(typeof p.description).toBe('string');
        expect(p.description.length).toBeGreaterThan(0);
        expect(p.arguments).toEqual([]);
      }
    });
  });

  describe('getPrompt', () => {
    test('returns a user message carrying the guide content for the topic', () => {
      const calls = [];
      const { getPrompt } = buildPromptHandlers({
        projectRoot: tmpRoot(),
        emitGuide: fakeEmitGuide(calls),
      });
      const res = getPrompt('generate');
      expect(res.messages).toHaveLength(1);
      expect(res.messages[0].role).toBe('user');
      expect(res.messages[0].content.type).toBe('text');
      expect(res.messages[0].content.text).toBe('GUIDE<generate>');
      expect(calls[0].topic).toBe('generate');
    });

    // #552: a workspace has no mode in 3.0. A config that still has one emits
    // the same single guide, and emitGuide is passed no mode.
    test('passes no mode to emitGuide, whatever the workspace config says', () => {
      const calls = [];
      const projectRoot = tmpRoot();
      fs.mkdirSync(path.join(projectRoot, '.glight'), { recursive: true });
      fs.writeFileSync(
        path.join(projectRoot, '.glight', 'config.json'),
        JSON.stringify({ mode: 'platform-aware' })
      );
      const { getPrompt } = buildPromptHandlers({ projectRoot, emitGuide: fakeEmitGuide(calls) });
      const res = getPrompt('execute');
      expect(calls[0].opts).toEqual({ projectRoot });
      expect(res.messages[0].content.text).toBe('GUIDE<execute>');
    });

    test('with no config it still emits the guide', () => {
      const calls = [];
      const { getPrompt } = buildPromptHandlers({
        projectRoot: tmpRoot(),
        emitGuide: fakeEmitGuide(calls),
      });
      getPrompt('setup');
      expect(calls[0].opts).not.toHaveProperty('mode');
    });

    test('passes projectRoot through to emitGuide', () => {
      const calls = [];
      const projectRoot = tmpRoot();
      const { getPrompt } = buildPromptHandlers({ projectRoot, emitGuide: fakeEmitGuide(calls) });
      getPrompt('setup');
      expect(calls[0].opts.projectRoot).toBe(projectRoot);
    });

    test('unknown prompt name throws', () => {
      const { getPrompt } = buildPromptHandlers({
        projectRoot: tmpRoot(),
        emitGuide: fakeEmitGuide([]),
      });
      expect(() => getPrompt('bogus')).toThrow();
    });
  });

  test('defaults emitGuide to the real emitter when not injected: the single guide', () => {
    const { emitGuide } = require('../../../src/guide/emitter');
    const projectRoot = tmpRoot();
    const { getPrompt } = buildPromptHandlers({ projectRoot });
    const res = getPrompt('execute');
    // Real guide content mentions the glight CLI.
    expect(res.messages[0].content.text).toContain('glight');
    expect(res.messages[0].content.text).toBe(emitGuide('execute', { projectRoot }));
  });

  // #621
  test('repair serves the same text as `glight guide repair`; a misspelling throws', () => {
    const { emitGuide } = require('../../../src/guide/emitter');
    const projectRoot = tmpRoot();
    const { getPrompt } = buildPromptHandlers({ projectRoot });
    expect(getPrompt('repair').messages[0].content.text).toBe(emitGuide('repair', { projectRoot }));
    expect(() => getPrompt('repairs')).toThrow(/unknown prompt/);
  });
});
