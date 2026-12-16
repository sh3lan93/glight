'use strict';

// #572: the one workspace step `glight setup` and `glight init` share. Given
// the project root and the discovery result, it refuses (previous, legacy,
// unsafe: the same failure workspaceFailure gives every other verb) or
// scaffolds, and reports what it created, the telemetry decision and the
// ancestor-shadow hint.

const fs = require('fs');
const os = require('os');
const path = require('path');

const { prepareWorkspace } = require('../../../src/workspace/prepare');
const { findWorkspaceRoot, workspaceFailure } = require('../../../src/workspace/discover');
const { PREVIOUS_WORKSPACE_DIRNAME, LEGACY_WORKSPACE_DIRNAME } = require('../../../src/workspace/layout');
const telemetry = require('../../../src/observe/telemetry');
const { userConfigEnv, grantLocalConsent } = require('../../helpers/user-config');

function tmp(prefix = 'glight-prepare-') {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

const configPath = (root) => path.join(root, '.glight', 'config.json');

beforeEach(() => telemetry._resetMemo());

describe('prepareWorkspace', () => {
  test('requires the discovery result', () => {
    const projectRoot = tmp();
    expect(() => prepareWorkspace({ projectRoot })).toThrow(/requires the discovery result/);
    expect(fs.existsSync(path.join(projectRoot, '.glight'))).toBe(false);
  });

  test('an unknown discovery kind throws and creates nothing', () => {
    const projectRoot = tmp();
    expect(() => prepareWorkspace({ projectRoot, workspace: { kind: 'odd' } })).toThrow(/unknown workspace kind "odd"/);
    expect(fs.existsSync(path.join(projectRoot, '.glight'))).toBe(false);
  });

  test('none: scaffolds, lists the created paths, reports the telemetry notice, no ancestor hint', () => {
    const projectRoot = tmp();
    const r = prepareWorkspace({ projectRoot, workspace: { kind: 'none', searched: [projectRoot] }, env: userConfigEnv() });
    expect(r.ok).toBe(true);
    expect(r.created).toContain(configPath(projectRoot));
    expect(r.created).toContain(path.join(projectRoot, '.glight', 'scenarios'));
    expect(r.upgraded).toEqual([]);
    expect(r.telemetry).toEqual({ enabled: false, reason: 'not_configured', notice: telemetry.CONSENT_NOTICE });
    expect(r.ancestorHint).toBeNull();
    expect(fs.existsSync(configPath(projectRoot))).toBe(true);
  });

  test('found at the project root: ok, no ancestor hint', () => {
    const projectRoot = tmp();
    prepareWorkspace({ projectRoot, workspace: { kind: 'none', searched: [projectRoot] }, env: userConfigEnv() });
    const r = prepareWorkspace({ projectRoot, workspace: findWorkspaceRoot(projectRoot), env: userConfigEnv() });
    expect(r.ok).toBe(true);
    expect(r.created).toEqual([]);
    expect(r.ancestorHint).toBeNull();
  });

  test('found above the project root: scaffolds here and the hint names the shadowed ancestor', () => {
    const ancestor = tmp();
    fs.mkdirSync(path.join(ancestor, '.git'));
    prepareWorkspace({ projectRoot: ancestor, workspace: { kind: 'none', searched: [ancestor] }, env: userConfigEnv() });
    const projectRoot = path.join(ancestor, 'app');
    fs.mkdirSync(projectRoot);
    const workspace = findWorkspaceRoot(projectRoot);
    expect(workspace).toMatchObject({ kind: 'found', root: ancestor });

    const r = prepareWorkspace({ projectRoot, workspace, env: userConfigEnv() });
    expect(r.ok).toBe(true);
    expect(fs.existsSync(configPath(projectRoot))).toBe(true);
    expect(r.ancestorHint).toContain(`ancestor directory (${ancestor})`);
    expect(r.ancestorHint).toContain(`This new workspace in ${projectRoot} shadows it`);
  });

  describe('refuses what every other verb refuses, with the same failure', () => {
    test('previous (a 1.x workspace)', () => {
      const projectRoot = tmp();
      fs.mkdirSync(path.join(projectRoot, PREVIOUS_WORKSPACE_DIRNAME));
      fs.writeFileSync(path.join(projectRoot, PREVIOUS_WORKSPACE_DIRNAME, 'config.json'), '{}\n');
      const workspace = findWorkspaceRoot(projectRoot);
      expect(workspace.kind).toBe('previous');
      const r = prepareWorkspace({ projectRoot, workspace });
      expect(r).toEqual({ ok: false, failure: workspaceFailure(workspace) });
      expect(r.failure.envelope.hint).toContain('glight migrate');
      expect(fs.existsSync(path.join(projectRoot, '.glight'))).toBe(false);
    });

    test('legacy (the visible folder)', () => {
      const projectRoot = tmp();
      fs.mkdirSync(path.join(projectRoot, LEGACY_WORKSPACE_DIRNAME));
      fs.writeFileSync(path.join(projectRoot, LEGACY_WORKSPACE_DIRNAME, 'config.json'), '{}\n');
      const workspace = findWorkspaceRoot(projectRoot);
      expect(workspace.kind).toBe('legacy');
      const r = prepareWorkspace({ projectRoot, workspace });
      expect(r).toEqual({ ok: false, failure: workspaceFailure(workspace) });
      expect(fs.existsSync(path.join(projectRoot, '.glight'))).toBe(false);
    });

    test('unsafe (a symlinked workspace) leaves the link target untouched', () => {
      const projectRoot = tmp();
      const outside = tmp('glight-prepare-outside-');
      fs.writeFileSync(path.join(outside, 'config.json'), '{}\n');
      fs.symlinkSync(outside, path.join(projectRoot, '.glight'));
      const workspace = findWorkspaceRoot(projectRoot);
      expect(workspace.kind).toBe('unsafe');
      const r = prepareWorkspace({ projectRoot, workspace });
      expect(r).toEqual({ ok: false, failure: workspaceFailure(workspace) });
      expect(fs.readdirSync(outside)).toEqual(['config.json']);
    });
  });

  test('a re-run leaves an existing config.json byte-identical', () => {
    const projectRoot = tmp();
    prepareWorkspace({ projectRoot, workspace: { kind: 'none', searched: [projectRoot] }, env: userConfigEnv() });
    const custom = JSON.stringify({ app_package: 'com.x', project_name: 'Demo' }, null, 2) + '\n';
    fs.writeFileSync(configPath(projectRoot), custom);
    const r = prepareWorkspace({ projectRoot, workspace: findWorkspaceRoot(projectRoot), env: userConfigEnv() });
    expect(r.ok).toBe(true);
    expect(r.created).toEqual([]);
    expect(fs.readFileSync(configPath(projectRoot), 'utf8')).toBe(custom);
  });

  test('reports the decision every verb acts on: a committed opt-in reads off until this user consents', () => {
    const projectRoot = tmp();
    fs.mkdirSync(path.join(projectRoot, '.glight'));
    fs.writeFileSync(configPath(projectRoot), JSON.stringify({ telemetry: { enabled: true } }, null, 2));
    const env = userConfigEnv({ GLIGHT_TELEMETRY_TOKEN: 'phc_real' });
    const workspace = findWorkspaceRoot(projectRoot);

    expect(prepareWorkspace({ projectRoot, workspace, env }).telemetry)
      .toMatchObject({ enabled: false, reason: 'not_consented_locally' });

    telemetry._resetMemo();
    grantLocalConsent(projectRoot, env);
    expect(prepareWorkspace({ projectRoot, workspace, env }).telemetry)
      .toMatchObject({ enabled: true, reason: 'enabled', notice: telemetry.CONSENT_NOTICE });
  });
});
