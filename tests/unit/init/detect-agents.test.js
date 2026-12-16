'use strict';

// #569 — `glight init` without --agent detects the agents a project uses from
// marker files in the project root and from the environment the agent's shell
// sets, then installs for each.

const fs = require('fs');
const os = require('os');
const path = require('path');

const { detectAgents, AGENT_MARKERS, AGENT_ENV } = require('../../../src/init/detect-agents');
const { HOSTS, SKILL_DEST } = require('../../../src/init/host-plan');

function tmpRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'glight-detect-'));
}

// Create `rel` under root, as an empty file or (with `dir`) a directory.
function touch(root, rel, { dir = false } = {}) {
  const p = path.join(root, rel);
  if (dir) {
    fs.mkdirSync(p, { recursive: true });
  } else {
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, '');
  }
}

describe('AGENT_MARKERS', () => {
  test('its keys are exactly HOSTS, in HOSTS order', () => {
    expect(Object.keys(AGENT_MARKERS)).toEqual(HOSTS);
  });

  test("copilot's skills-folder marker is the folder init writes its skills to", () => {
    expect(AGENT_MARKERS.copilot).toContain(SKILL_DEST.copilot);
  });

  test('copilot never uses a bare .github marker', () => {
    expect(AGENT_MARKERS.copilot).not.toContain('.github');
  });
});

describe('AGENT_ENV', () => {
  test('names only hosts in HOSTS, none for cursor or copilot', () => {
    for (const agent of Object.keys(AGENT_ENV)) expect(HOSTS).toContain(agent);
    expect(AGENT_ENV.cursor).toBeUndefined();
    expect(AGENT_ENV.copilot).toBeUndefined();
  });
});

describe('detectAgents', () => {
  test('an empty project with an empty env detects nothing', () => {
    expect(detectAgents(tmpRoot(), {})).toEqual([]);
  });

  const FILE_CASES = [
    ['claude', 'CLAUDE.md', false],
    ['claude', '.claude', true],
    ['cursor', '.cursor', true],
    ['cursor', '.cursorrules', false],
    ['gemini', 'GEMINI.md', false],
    ['gemini', '.gemini', true],
    ['copilot', path.join('.github', 'copilot-instructions.md'), false],
    ['copilot', path.join('.github', 'skills'), true],
    ['agents', 'AGENTS.md', false],
    ['agents', '.agents', true],
  ];

  test.each(FILE_CASES)('%s is detected by the marker %s', (agent, marker, dir) => {
    const root = tmpRoot();
    touch(root, marker, { dir });
    expect(detectAgents(root, {})).toEqual([{ agent, by: 'file', marker }]);
  });

  test('a bare .github directory detects nothing', () => {
    const root = tmpRoot();
    touch(root, path.join('.github', 'workflows', 'ci.yml'));
    expect(detectAgents(root, {})).toEqual([]);
  });

  test('a symlink marker counts even when its target is missing', () => {
    const root = tmpRoot();
    fs.symlinkSync(path.join(root, 'nowhere'), path.join(root, 'CLAUDE.md'));
    expect(detectAgents(root, {})).toEqual([{ agent: 'claude', by: 'file', marker: 'CLAUDE.md' }]);
  });

  test('a marker whose parent is a file (ENOTDIR) is absent', () => {
    const root = tmpRoot();
    touch(root, '.github'); // a file where a directory would be
    expect(detectAgents(root, {})).toEqual([]);
  });

  test('a filesystem error other than absence propagates', () => {
    const boom = Object.assign(new Error('EIO: i/o error'), { code: 'EIO' });
    const spy = jest.spyOn(fs, 'lstatSync').mockImplementation(() => { throw boom; });
    try {
      expect(() => detectAgents(tmpRoot(), {})).toThrow(boom);
    } finally {
      spy.mockRestore();
    }
  });

  test.each([
    ['claude', 'CLAUDECODE', '1'],
    ['gemini', 'GEMINI_CLI', '1'],
    ['agents', 'CODEX_THREAD_ID', 'thread-abc'],
  ])('%s is detected by %s=%s', (agent, name, value) => {
    expect(detectAgents(tmpRoot(), { [name]: value })).toEqual([{ agent, by: 'env', marker: name }]);
  });

  test.each([
    ['CLAUDECODE', '0'],
    ['GEMINI_CLI', '0'],
    ['CLAUDECODE', ''],
    ['GEMINI_CLI', 'true'],
    ['CODEX_THREAD_ID', ''],
  ])('%s=%j does not count', (name, value) => {
    expect(detectAgents(tmpRoot(), { [name]: value })).toEqual([]);
  });

  test('the union of file and env detection, in HOSTS order', () => {
    const root = tmpRoot();
    touch(root, 'AGENTS.md');
    touch(root, '.cursorrules');
    expect(detectAgents(root, { GEMINI_CLI: '1' })).toEqual([
      { agent: 'cursor', by: 'file', marker: '.cursorrules' },
      { agent: 'gemini', by: 'env', marker: 'GEMINI_CLI' },
      { agent: 'agents', by: 'file', marker: 'AGENTS.md' },
    ]);
  });

  test('one entry per agent: a file marker wins over the env, the first marker wins over the second', () => {
    const root = tmpRoot();
    touch(root, 'CLAUDE.md');
    touch(root, '.claude', { dir: true });
    expect(detectAgents(root, { CLAUDECODE: '1' })).toEqual([
      { agent: 'claude', by: 'file', marker: 'CLAUDE.md' },
    ]);
  });
});
