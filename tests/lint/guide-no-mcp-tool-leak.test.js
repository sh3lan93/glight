'use strict';

const { emitGuide, emitBootstrap } = require('../../src/guide/emitter');
const { allHostsStaleNotice } = require('./stale-notice-fixture');

const TOPICS = ['generate', 'execute', 'setup', 'repair'];

// Spelled out, so a new topic fails here until this guard covers it.
it('covers every guide topic', () => {
  expect(TOPICS).toEqual(Object.keys(require('../../src/guide/emitter').TOPICS));
});

// The CLI is the only interface the agent should see. Any leaked raw
// mobile-mcp tool name (mobile_list_elements_on_screen, mobile_tap, ...) is a
// contract break — the agent must drive the device through `glight` verbs.
const MCP_TOOL = /\bmobile_[a-z_]+/;

describe('guide emitter — no leaked mobile-mcp tool names', () => {
  for (const topic of TOPICS) {
    it(`${topic} names no mobile_* tool`, () => {
      expect(emitGuide(topic)).not.toMatch(MCP_TOOL);
    });
  }

  it('bootstrap names no mobile_* tool', () => {
    expect(emitBootstrap()).not.toMatch(MCP_TOOL);
  });

  // #144: prepended to guide output when a host integration is stale.
  it('the stale-integration notice names no mobile_* tool', () => {
    expect(allHostsStaleNotice()).not.toMatch(MCP_TOOL);
  });
});
