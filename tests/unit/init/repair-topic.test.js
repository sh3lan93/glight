'use strict';

// #621: the `repair` topic as `glight init` installs it, and what a project
// initialised by the release before it sees.

const fs = require('fs');
const os = require('os');
const path = require('path');

const { handleInit, handleGuide, handleDoctor } = require('../../../src/cli');
const { findWorkspaceRoot } = require('../../../src/workspace/discover');
const { HOSTS, SKILL_DEST, claudeCommandBody, inspectHosts, planHost } = require('../../../src/init/host-plan');
const { renderStaleNotice } = require('../../../src/init/stale-notice');

// The bytes 3.5.0-rc.4 `glight init --agent all` wrote, captured from that
// release and kept literal: deriving them from today's plan would prove nothing.
const PREVIOUS_FILES = require('./fixtures/host-files-3.5.0-rc.4.json');

const COMMAND = path.join('.claude', 'commands', 'glight-repair.md');
const RULE = path.join('.cursor', 'rules', 'glight.mdc');
const skillOf = (agent) => path.join(SKILL_DEST[agent], 'glight-repair', 'SKILL.md');
const REPAIR_FILES = [COMMAND, ...HOSTS.map(skillOf)].sort();

// The rc.4 files whose bytes today's init would change: the cursor rule, whose
// topic list gained repair, and any file a later release changes. Computed, so
// a later change to an invariant or the verb map does not break this test;
// the rule being among them is asserted.
const CURRENT = Object.fromEntries(HOSTS.flatMap((a) => planHost(a).files.map((f) => [f.rel, f.content])));
const CHANGED = Object.keys(PREVIOUS_FILES).filter((rel) => PREVIOUS_FILES[rel] !== CURRENT[rel]).sort();

const tmpRoot = () => fs.mkdtempSync(path.join(os.tmpdir(), 'glight-repair-topic-'));
const read = (root, rel) => fs.readFileSync(path.join(root, rel), 'utf8');

function write(root, rel, content) {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

function init(projectRoot, agent) {
  const r = handleInit({ projectRoot, workspace: findWorkspaceRoot(projectRoot) }, agent);
  expect(r.exitKind).toBe('ok');
  const { data } = r.envelope;
  const changes = data.agents ? data.agents.flatMap((a) => a.changes) : data.changes;
  return changes.map((c) => ({ rel: path.relative(projectRoot, c.path), status: c.status }));
}

describe.each([...HOSTS, 'all'])('glight init --agent %s installs repair', (agent) => {
  const hosts = agent === 'all' ? HOSTS : [agent];

  test('the skill, the claude command and the cursor rule; a second run changes no byte', () => {
    const root = tmpRoot();
    const first = init(root, agent);
    const owned = [...hosts.map(skillOf), ...(hosts.includes('claude') ? [COMMAND] : [])];
    for (const rel of owned) expect(first).toContainEqual({ rel, status: 'created' });
    for (const host of hosts) expect(read(root, skillOf(host))).toContain('name: glight-repair');
    if (hosts.includes('claude')) expect(read(root, COMMAND)).toBe(claudeCommandBody('repair'));
    if (hosts.includes('cursor')) expect(read(root, RULE)).toContain('(generate|execute|setup|repair)');

    const bytes = first.map(({ rel }) => read(root, rel));
    const second = init(root, agent);
    expect(second.map((c) => c.status)).toEqual(first.map(() => 'unchanged'));
    expect(second.map(({ rel }) => read(root, rel))).toEqual(bytes);
  });
});

describe('a project initialised by the release before repair', () => {
  function previousProject() {
    const root = tmpRoot();
    for (const [rel, content] of Object.entries(PREVIOUS_FILES)) write(root, rel, content);
    const mcp = `${JSON.stringify({ mcpServers: { glight: { command: 'glight', args: ['mcp'] } } }, null, 2)}\n`;
    write(root, '.mcp.json', mcp);
    write(root, path.join('.cursor', 'mcp.json'), mcp);
    return root;
  }

  const notCurrent = (root) => inspectHosts(root)
    .flatMap((h) => h.files)
    .filter((f) => f.status !== 'current')
    .map((f) => ({ rel: path.relative(root, f.path), status: f.status }));

  test('the fixture is the three topics, the old rule text and no repair file', () => {
    expect(Object.keys(PREVIOUS_FILES)).toHaveLength(19);
    expect(PREVIOUS_FILES[RULE]).toContain('(generate|execute|setup) before a workflow.');
    expect(Object.keys(PREVIOUS_FILES).filter((rel) => rel.includes('repair'))).toEqual([]);
  });

  test('every host is stale: the repair files missing, the changed files (the cursor rule) outdated, nothing else', () => {
    const root = previousProject();
    expect(inspectHosts(root).filter((h) => h.stale).map((h) => h.agent)).toEqual(HOSTS);
    const off = notCurrent(root);
    expect(CHANGED).toContain(RULE);
    expect(off.filter((f) => f.status === 'outdated').map((f) => f.rel).sort()).toEqual(CHANGED);
    expect(off.filter((f) => f.status === 'missing').map((f) => f.rel).sort()).toEqual(REPAIR_FILES);
  });

  test('`glight guide execute` starts with the stale notice', () => {
    const root = previousProject();
    const notice = renderStaleNotice(inspectHosts(root).filter((h) => h.stale));
    expect(notice).toMatch(/^> \*\*Notice/);
    expect(handleGuide({ projectRoot: root }, 'execute').raw.startsWith(notice)).toBe(true);
  });

  test('doctor stays ok and names the missing repair files', () => {
    const root = previousProject();
    const { envelope, exitKind } = handleDoctor({ projectRoot: root, env: {} });
    expect(exitKind).toBe('ok');
    expect(envelope.ok).toBe(true);
    expect(envelope.data.stale).toEqual(HOSTS);
    const missing = envelope.data.hosts
      .flatMap((h) => h.files)
      .filter((f) => f.status === 'missing')
      .map((f) => path.relative(root, f.path))
      .sort();
    expect(missing).toEqual(REPAIR_FILES);
    expect(envelope.hint).toContain('glight init --agent all');
  });

  test('init writes only the changed files and the repair files, and the project is current again', () => {
    const root = previousProject();
    const changes = init(root, 'all');
    const written = changes.filter((c) => c.status !== 'unchanged');
    expect(written.filter((c) => c.status === 'updated').map((c) => c.rel).sort()).toEqual(CHANGED);
    expect(written.filter((c) => c.status === 'created').map((c) => c.rel).sort()).toEqual(REPAIR_FILES);
    for (const [rel, content] of Object.entries(PREVIOUS_FILES)) {
      if (!CHANGED.includes(rel)) expect(read(root, rel)).toBe(content);
    }
    expect(inspectHosts(root).filter((h) => h.stale)).toEqual([]);
    expect(handleGuide({ projectRoot: root }, 'execute').raw).not.toContain('**Notice');
  });
});
