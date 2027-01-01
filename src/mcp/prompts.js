'use strict';

// MCP prompt handlers for the `glight mcp` server.
//
// The workflows are exposed as USER-CONTROLLED MCP prompts (not tools — the
// device stays behind CLI verbs). Each prompt injects the version-matched
// `glight guide <topic>` content as a single user message, so an agent that
// selects e.g. the `generate` prompt receives the exact same guidance a human
// would get from `glight guide generate`.
//
// Naming scheme: prompts are named by the BARE topic (emitter.TOPICS) —
// identical to the `glight guide <topic>` argument, so the two surfaces stay
// one-to-one and self-documenting.

const guideEmitter = require('../guide/emitter');

const PROMPT_TOPICS = Object.keys(guideEmitter.TOPICS);

const DESCRIPTIONS = {
  generate: 'Author a mobile test scenario by exploring the app with glight verbs.',
  execute: 'Replay a scenario step-by-step and record the run results.',
  setup: 'Initialise the .glight/ workspace and config.',
  repair: 'Find why a run failed and propose a tested fix.',
};

// Build the { listPrompts, getPrompt } pair. emitGuide is injectable so the
// handlers can be unit-tested without touching the real guide files. Every
// workspace gets the same guide since 3.0 (#552): no mode is read.
function buildPromptHandlers({ projectRoot, emitGuide } = {}) {
  const emit = emitGuide || guideEmitter.emitGuide;

  function listPrompts() {
    return PROMPT_TOPICS.map((topic) => ({
      name: topic,
      description: DESCRIPTIONS[topic],
      arguments: [],
    }));
  }

  function getPrompt(name) {
    if (!PROMPT_TOPICS.includes(name)) {
      throw new Error(`unknown prompt: ${name}`);
    }
    const text = emit(name, { projectRoot });
    return {
      description: DESCRIPTIONS[name],
      messages: [{ role: 'user', content: { type: 'text', text } }],
    };
  }

  return { listPrompts, getPrompt };
}

module.exports = { buildPromptHandlers, PROMPT_TOPICS, DESCRIPTIONS };
