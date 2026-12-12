'use strict';

// No literal secret in a scenario example (#535). Scenarios are committed and
// shared, so a password, token or key is read from the environment with
// `${env.NAME}`, and the guides teach the agent to record exactly that. The
// generate guide's subscenario example and the docs once typed `Test123` and
// `password123`; an agent copies what it is shown.
//
// Over every JSON example in the guide content and the shipping-doc corpus
// (fenced ```json blocks, and inline `{ ... }` code spans that parse as JSON),
// a step whose `id`, `description` or `target` names a secret must give its
// `value` as a `${...}` reference, and a `with` entry whose name names a secret
// must pass a `${...}` reference (or a non-string, which is no secret).
// The guide content and the generate docs page must parse whole, so a block
// this guard cannot read fails rather than shrinking the corpus.

const fs = require('fs');
const path = require('path');

const { REPO_ROOT, shippingDocs } = require('./docs-corpus');
const { fencedBlocks } = require('./markdown');

const GUIDE_DIR = 'src/guide/content';
const MUST_PARSE = new Set(['docs/guides/generate.md']);

const SECRET_WORD = /password|passwd|secret|token|credential|api[_ -]?key/i;
const REFERENCE = /^\$\{[^}]+\}$/;

// A guide's `{{placeholder}}` is filled at emit time; any word parses.
const fillPlaceholders = (text) => text.replace(/\{\{\s*[\w.]+\s*\}\}/g, 'x');

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

// Every JSON example in one markdown text, as { doc, where } plus parse
// failures of fenced blocks.
function examplesIn(text) {
  const docs = [];
  const unparsed = [];
  for (const block of fencedBlocks(text).filter((b) => b.lang === 'json')) {
    const body = fillPlaceholders(block.lines.join('\n'));
    // A block may show one member of a document (`"steps": [ ... ]`).
    const doc = parseJson(body) ?? parseJson(`{${body}}`);
    if (doc === undefined) unparsed.push(`json block at line ${block.startLine}`);
    else docs.push({ doc, where: `line ${block.startLine}` });
  }
  // Inline code spans that hold a whole JSON object.
  // Prose like `{typed, env}` is not JSON and is passed over.
  for (const m of text.matchAll(/`(\{[^`\n]*\})`/g)) {
    const doc = parseJson(fillPlaceholders(m[1]));
    if (doc !== undefined) docs.push({ doc, where: `inline ${m[1].slice(0, 40)}` });
  }
  return { docs, unparsed };
}

// Each object in a parsed JSON value, depth-first.
function* objects(value) {
  if (Array.isArray(value)) {
    for (const v of value) yield* objects(v);
  } else if (value && typeof value === 'object') {
    yield value;
    for (const v of Object.values(value)) yield* objects(v);
  }
}

const isStep = (o) => typeof o.action === 'string';
const namesSecret = (step) => ['id', 'description', 'target'].some((k) => typeof step[k] === 'string' && SECRET_WORD.test(step[k]));

// The literal secrets in one parsed example, and how many secret-bearing
// fields were checked (so the guard is seen to check something).
function literalSecrets(doc) {
  const found = [];
  let checked = 0;
  for (const o of objects(doc)) {
    if (!isStep(o)) continue;
    if (namesSecret(o) && typeof o.value === 'string') {
      checked += 1;
      if (!REFERENCE.test(o.value)) found.push(`step ${o.id}: value ${JSON.stringify(o.value)}`);
    }
    if (o.with && typeof o.with === 'object') {
      for (const [name, v] of Object.entries(o.with)) {
        if (!SECRET_WORD.test(name) || typeof v !== 'string') continue;
        checked += 1;
        if (!REFERENCE.test(v)) found.push(`step ${o.id}: with.${name} ${JSON.stringify(v)}`);
      }
    }
  }
  return { found, checked };
}

function corpus() {
  const guides = fs.readdirSync(path.join(REPO_ROOT, GUIDE_DIR))
    .filter((f) => f.endsWith('.md'))
    .map((f) => `${GUIDE_DIR}/${f}`);
  return [...new Set([...guides, ...shippingDocs()])].sort();
}

function scan(files, read) {
  const offenders = [];
  const unparsed = [];
  let checked = 0;
  for (const rel of files) {
    const ex = examplesIn(read(rel));
    if (rel.startsWith(`${GUIDE_DIR}/`) || MUST_PARSE.has(rel)) unparsed.push(...ex.unparsed.map((u) => `${rel}: ${u}`));
    for (const { doc, where } of ex.docs) {
      const r = literalSecrets(doc);
      checked += r.checked;
      offenders.push(...r.found.map((f) => `${rel} (${where}): ${f}`));
    }
  }
  return { offenders, unparsed, checked };
}

const readRepo = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');

describe('no literal secret in a scenario example (#535)', () => {
  const result = scan(corpus(), readRepo);

  test('the guides and the generate docs page parse, so nothing is skipped', () => {
    expect(result.unparsed).toEqual([]);
  });

  test('the corpus holds secret-bearing steps to check', () => {
    expect(result.checked).toBeGreaterThanOrEqual(10);
  });

  test('every secret-bearing step reads a ${...} reference', () => {
    expect(result.offenders).toEqual([]);
  });

  test('the rule flags a literal password value and a literal with entry', () => {
    const doc = { steps: [
      { id: 'type_password', action: 'type', value: 'password123', description: 'Enter the password' },
      { id: 'sign_in', action: 'run_scenario', subscenario: 'sign_in', with: { password: 'Test123', email: 'a@b.c' }, description: 'Sign in' },
      { id: 'type_pw_ok', action: 'type', value: '${env.LOGIN_PASSWORD}', description: 'Enter the password' },
    ] };
    expect(literalSecrets(doc).found).toEqual([
      'step type_password: value "password123"',
      'step sign_in: with.password "Test123"',
    ]);
  });

  test('an inline code span holding a step is read', () => {
    const md = 'Record `{ "id": "type_password", "action": "type", "value": "hunter2", "description": "x" }` here.';
    const { docs } = examplesIn(md);
    expect(docs.flatMap(({ doc }) => literalSecrets(doc).found)).toEqual(['step type_password: value "hunter2"']);
  });
});
