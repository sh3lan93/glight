'use strict';

// #601: after a graduated npm release, release.yml updates the MCP registry
// entry (server.json) on its own, in a job of its own. This guard pins the
// properties the maintainer asked for, each of which a later edit could undo
// without any other test noticing:
//
//   a. Only a graduated version that npm actually published reaches the
//      registry: the job needs publish-npm, repeats its rc guard, and runs
//      only when publish-npm succeeded.
//   b. The credential is GitHub OIDC alone: permissions are exactly
//      contents: read + id-token: write, and the job reads no secret.
//   c. A registry failure cannot block or undo the npm release: neither
//      publish-npm nor the GitHub Release depends on this job, and publish-npm
//      itself never runs the publisher.
//   d. The publisher binary is pinned to a release and checked against a
//      pinned SHA-256 before it runs, on the one runner arch that hash fits.
//   e. server.json names the version being released before anything is sent,
//      and the publish is safe to re-run (--skip-existing).
const { loadWorkflow, runs, asList } = require('./workflow-guard');

const JOB = 'publish-mcp-registry';
const RC_GUARD = "!contains(needs.resolve.outputs.version, '-')";

const jobs = () => loadWorkflow('.github/workflows/release.yml').jobs;
const job = () => {
  const j = jobs()[JOB];
  if (!j) throw new Error(`release.yml has no ${JOB} job`);
  return j;
};
const scripts = () => runs(job().steps);
const indexOfRun = (needle) => scripts().findIndex((cmd) => cmd.includes(needle));

describe('MCP registry publishing from release.yml (#601)', () => {
  test('a. it needs publish-npm, repeats the rc guard and runs only after publish-npm succeeded', () => {
    const j = job();
    expect(asList(j.needs)).toEqual(expect.arrayContaining(['resolve', 'publish-npm']));
    expect(j.if).toBe(
      `\${{ ${RC_GUARD} && needs.publish-npm.result == 'success' }}`,
    );
    expect(j['continue-on-error']).toBeUndefined();
  });

  test('b. its permissions are exactly contents: read and id-token: write', () => {
    expect(job().permissions).toEqual({ contents: 'read', 'id-token': 'write' });
  });

  test('b. it reads no secret: OIDC is the only credential', () => {
    expect(JSON.stringify(job())).not.toMatch(/secrets\./);
  });

  test('c. neither publish-npm nor the GitHub Release waits on it', () => {
    for (const [name, other] of Object.entries(jobs())) {
      if (name === JOB) continue;
      expect({ job: name, needs: asList(other.needs) }).not.toEqual(
        expect.objectContaining({ needs: expect.arrayContaining([JOB]) }),
      );
    }
  });

  test('c. publish-npm never runs the registry publisher', () => {
    expect(JSON.stringify(jobs()['publish-npm'])).not.toMatch(/mcp-publisher/);
  });

  test('d. the publisher is pinned to a release tag and a SHA-256', () => {
    const env = job().env || {};
    expect(env.MCP_PUBLISHER_VERSION).toMatch(/^v\d+\.\d+\.\d+$/);
    expect(env.MCP_PUBLISHER_SHA256).toMatch(/^[0-9a-f]{64}$/);
  });

  test('d. the download is checked against the pinned hash before the binary first runs', () => {
    const at = indexOfRun('releases/download/');
    expect(at).toBeGreaterThan(-1);
    const script = scripts()[at];
    expect(script).toMatch(/set -euo pipefail/);
    expect(script).toMatch(/releases\/download\/\$\{MCP_PUBLISHER_VERSION\}/);
    expect(script).not.toMatch(/releases\/latest/);
    // The pinned hash is for linux_amd64 only; any other runner fails here.
    expect(script).toMatch(/Linux-x86_64/);
    expect(script).toMatch(/\$\{MCP_PUBLISHER_SHA256\}.*\| sha256sum --check --strict/);
    expect(script.indexOf('sha256sum')).toBeLessThan(script.indexOf('tar '));

    // No step before the download runs the binary, and within it the first
    // run comes after the hash check.
    expect(indexOfRun('./mcp-publisher')).toBeGreaterThanOrEqual(at);
    const firstRun = script.indexOf('./mcp-publisher');
    if (firstRun > -1) expect(firstRun).toBeGreaterThan(script.indexOf('sha256sum'));
  });

  test('e. server.json is checked against the released version before anything is sent', () => {
    const check = indexOfRun('jq -r .version server.json');
    expect(check).toBeGreaterThan(-1);
    const step = job().steps.filter(Boolean)[check];
    expect(step.env.VERSION).toBe('${{ needs.resolve.outputs.version }}');
    expect(step.run).toMatch(/registryType *== *"npm"/);
    expect(check).toBeLessThan(indexOfRun('./mcp-publisher login'));
  });

  test('e. validate, wait for npm, OIDC login, then a re-runnable publish, in that order', () => {
    const order = [
      './mcp-publisher validate',
      './mcp-publisher wait-for-npm',
      './mcp-publisher login github-oidc',
      './mcp-publisher publish --skip-existing',
    ].map(indexOfRun);
    expect(order.every((i) => i > -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  test('no step in the job is neutralised by continue-on-error or if', () => {
    for (const step of job().steps.filter(Boolean)) {
      expect({ step: step.name || step.run || step.uses, coe: step['continue-on-error'] }).toEqual(
        expect.objectContaining({ coe: undefined }),
      );
      expect({ step: step.name || step.run || step.uses, if: step.if }).toEqual(
        expect.objectContaining({ if: undefined }),
      );
    }
  });
});
