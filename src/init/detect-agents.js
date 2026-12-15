'use strict';

// Which agents a project uses, for `glight init` run without --agent (#569).
//
// Two signals, checked per host in HOSTS order:
//   1. a marker file or folder in the project root that the agent itself reads
//      or writes (checked for existence only: nothing is read, and a symlink
//      counts as present without being followed);
//   2. an environment variable the agent sets in the shell it runs commands in.
// Each host appears at most once. A file marker wins over the environment, and
// the first marker found, in AGENT_MARKERS order, is the one reported.

const fs = require('fs');
const path = require('path');

const { HOSTS, SKILL_DEST } = require('./host-plan');
const { ownValue } = require('../util/own-key');

// Keys must equal HOSTS, in HOSTS order (tests/unit/init/detect-agents.test.js).
// These are files and folders the AGENT itself reads, not where init writes:
// `.claude` stays a marker wherever glight puts its skills. The one exception
// is copilot's skills folder, which is both, so it comes from SKILL_DEST.
// copilot never uses a bare `.github`: nearly every GitHub repository has one,
// whether or not anyone uses Copilot there.
const AGENT_MARKERS = Object.freeze({
  claude: Object.freeze(['CLAUDE.md', '.claude']),
  cursor: Object.freeze(['.cursor', '.cursorrules']),
  gemini: Object.freeze(['GEMINI.md', '.gemini']),
  copilot: Object.freeze([path.join('.github', 'copilot-instructions.md'), SKILL_DEST.copilot]),
  agents: Object.freeze(['AGENTS.md', '.agents']),
});

// The variable each agent sets in its shell, and the test its value must pass.
// cursor and copilot are left out: neither documents an official variable.
const AGENT_ENV = Object.freeze({
  // Claude Code sets CLAUDECODE=1: https://code.claude.com/docs/en/env-vars
  claude: Object.freeze({ name: 'CLAUDECODE', matches: (v) => v === '1' }),
  // Gemini CLI sets GEMINI_CLI=1: https://geminicli.com/docs/tools/shell
  gemini: Object.freeze({ name: 'GEMINI_CLI', matches: (v) => v === '1' }),
  // Codex CLI sets CODEX_THREAD_ID to the thread id:
  // openai/codex codex-rs/core/src/exec_env.rs
  agents: Object.freeze({ name: 'CODEX_THREAD_ID', matches: (v) => typeof v === 'string' && v !== '' }),
});

// lstat errors that mean "not there". Narrower than ADVISORY_FS_CODES on
// purpose: an unreadable root (EACCES, EPERM) must fail init, not read as
// "no agent detected".
const ABSENT_CODES = new Set(['ENOENT', 'ENOTDIR']);

function exists(p) {
  try {
    fs.lstatSync(p);
    return true;
  } catch (err) {
    if (err && ABSENT_CODES.has(err.code)) return false;
    throw err;
  }
}

function detectAgents(projectRoot, env = process.env) {
  const found = [];
  for (const agent of HOSTS) {
    const marker = ownValue(AGENT_MARKERS, agent, []).find((rel) => exists(path.join(projectRoot, rel)));
    if (marker) {
      found.push({ agent, by: 'file', marker });
      continue;
    }
    const spec = ownValue(AGENT_ENV, agent);
    if (spec && spec.matches(ownValue(env, spec.name))) {
      found.push({ agent, by: 'env', marker: spec.name });
    }
  }
  return found;
}

module.exports = { AGENT_MARKERS, AGENT_ENV, detectAgents };
