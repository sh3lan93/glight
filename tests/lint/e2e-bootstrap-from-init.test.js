'use strict';

// tests/lint/e2e-bootstrap-from-init.test.js
//
// #576 (PRD #571): since 3.2 `glight init` creates the `.glight/` workspace,
// and one real-device E2E leg must prove it by starting from `glight init`
// alone, with no `glight setup`. The harness picks its bootstrap from
// E2E_BOOTSTRAP (sample-app/scripts/lib/bootstrap.js). Fail when:
//
//   a. across the Android E2E workflow's legs (its matrix, expanded), not
//      exactly one leg resolves E2E_BOOTSTRAP to `init`, that leg is not the
//      legacy-engine leg, or no leg resolves it to `setup`. The Android
//      workflow runs on every src/ change, so an init regression fails a PR;
//      the other leg keeps `glight setup` covered.
//   b. the iOS E2E workflow resolves E2E_BOOTSTRAP to anything but `setup`.
//   c. either workflow sets E2E_BOOTSTRAP inside an executed script, where
//      this guard could not see it.
//   d. run-e2e.mjs does not create its workspace through bootstrapWorkspace,
//      or still calls `glight setup` itself.
//
// E2E_BOOTSTRAP is resolved per leg as GitHub would (step env over job env
// over workflow env; unset is the harness default), for literal values and
// the one expression form `${{ matrix.<k> == '<v>' && '<a>' || '<b>' }}`.
// Anything else throws, so a new form must be taught here rather than guessed.

const fs = require('fs');
const path = require('path');

const { REPO_ROOT } = require('./docs-corpus');
const { loadWorkflow, executedScripts } = require('./workflow-guard');
const { e2eBootstrap, DEFAULT_BOOTSTRAP } = require('../../sample-app/scripts/lib/bootstrap');

const ANDROID_WORKFLOW = '.github/workflows/sample-app-e2e-android.yml';
const IOS_WORKFLOW = '.github/workflows/sample-app-e2e-ios.yml';
const HARNESS = 'sample-app/scripts/run-e2e.mjs';
const E2E_SCRIPT = /node sample-app\/scripts\/run-e2e\.mjs/;
const VAR = 'E2E_BOOTSTRAP';

// Every combination of a job's matrix. include/exclude would change the legs
// in ways this guard does not model, so they throw.
function legs(job, file) {
  const matrix = (job.strategy && job.strategy.matrix) || {};
  for (const key of ['include', 'exclude']) {
    if (key in matrix) throw new Error(`${file}: matrix ${key} is not modelled by this guard`);
  }
  return Object.entries(matrix).reduce(
    (acc, [key, values]) => {
      if (!Array.isArray(values)) throw new Error(`${file}: matrix.${key} is not a list`);
      return acc.flatMap((c) => values.map((v) => ({ ...c, [key]: v })));
    },
    [{}]
  );
}

const TERNARY = /^\$\{\{\s*matrix\.([A-Za-z_][\w-]*)\s*==\s*'([^']*)'\s*&&\s*'([^']*)'\s*\|\|\s*'([^']*)'\s*\}\}$/;

function resolveValue(value, leg, where) {
  if (value === undefined) return DEFAULT_BOOTSTRAP;
  const text = String(value).trim();
  if (!text.includes('${{')) return text;
  const m = TERNARY.exec(text);
  if (!m) throw new Error(`${where}: unsupported ${VAR} expression ${text}`);
  const [, key, eq, then, otherwise] = m;
  if (!(key in leg)) throw new Error(`${where}: ${VAR} reads matrix.${key}, which the matrix lacks`);
  return String(leg[key]) === eq ? then : otherwise;
}

const pick = (env) => (env && typeof env === 'object' && VAR in env ? env[VAR] : undefined);

// [{ leg, bootstrap }] for the job that runs the harness in this workflow.
function resolvedLegs(file) {
  const wf = loadWorkflow(file);
  const entries = Object.entries(wf.jobs || {}).filter(([, j]) =>
    executedScripts(j.steps || []).some((sc) => E2E_SCRIPT.test(sc))
  );
  if (entries.length !== 1) throw new Error(`${file}: expected one job running the E2E harness, found ${entries.length}`);
  const [id, job] = entries[0];
  const step = (job.steps || []).find((s) => s && executedScripts([s]).some((sc) => E2E_SCRIPT.test(sc)));
  const raw = [pick(step.env), pick(job.env), pick(wf.env)].find((v) => v !== undefined);
  return legs(job, file).map((leg) => {
    const bootstrap = resolveValue(raw, leg, `${file}#${id}`);
    // The harness's own parser: a value it would reject fails here too.
    e2eBootstrap({ [VAR]: bootstrap });
    return { leg, bootstrap };
  });
}

describe('sample-app E2E: one leg starts from glight init (#576)', () => {
  test('a. exactly the Android legacy-engine leg uses init; another leg uses setup', () => {
    const resolved = resolvedLegs(ANDROID_WORKFLOW);
    const init = resolved.filter((r) => r.bootstrap === 'init');
    expect(init.map((r) => r.leg)).toEqual([expect.objectContaining({ engine: 'legacy' })]);
    expect(resolved.filter((r) => r.bootstrap === 'setup').length).toBeGreaterThan(0);
  });

  test('b. the iOS workflow keeps glight setup', () => {
    const resolved = resolvedLegs(IOS_WORKFLOW);
    expect(resolved.length).toBeGreaterThan(0);
    expect(resolved.map((r) => r.bootstrap)).toEqual(resolved.map(() => 'setup'));
  });

  test.each([ANDROID_WORKFLOW, IOS_WORKFLOW])('c. %s sets E2E_BOOTSTRAP in no executed script', (file) => {
    const wf = loadWorkflow(file);
    const scripts = Object.values(wf.jobs || {}).flatMap((j) => executedScripts(j.steps || []));
    expect(scripts.filter((sc) => new RegExp(`\\b${VAR}\\b`).test(sc))).toEqual([]);
  });

  test('d. run-e2e.mjs creates its workspace through bootstrapWorkspace, never a bare glight setup', () => {
    const src = fs.readFileSync(path.join(REPO_ROOT, HARNESS), 'utf8');
    expect(src).toMatch(/require\(\s*'\.\/lib\/bootstrap\.js'\s*\)/);
    expect(src).toMatch(/await\s+bootstrapWorkspace\(\s*glight\.run\s*,\s*bootstrap\s*,/);
    expect(src).not.toMatch(/\.run\(\s*\[\s*'setup'/);
  });
});

describe('the resolver this guard uses', () => {
  test('literal, unset and the matrix ternary resolve; anything else throws', () => {
    expect(resolveValue(undefined, {}, 'x')).toBe('setup');
    expect(resolveValue('init', {}, 'x')).toBe('init');
    const expr = "${{ matrix.engine == 'legacy' && 'init' || 'setup' }}";
    expect(resolveValue(expr, { engine: 'legacy' }, 'x')).toBe('init');
    expect(resolveValue(expr, { engine: 'mobilecli' }, 'x')).toBe('setup');
    expect(() => resolveValue('${{ matrix.bootstrap }}', { bootstrap: 'init' }, 'x')).toThrow(/unsupported/);
    expect(() => resolveValue(expr, {}, 'x')).toThrow(/matrix\.engine/);
  });
});
