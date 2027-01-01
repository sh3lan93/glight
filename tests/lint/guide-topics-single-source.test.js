'use strict';

// One topic list (#621). `TOPICS` in src/guide/emitter.js is the source; every
// other surface derives its list from it. The expected list below is spelled
// out on purpose and never derived: a topic added to, or lost from, the source
// fails here until someone means it.

const fs = require('fs');
const path = require('path');

const { stripComments } = require('./js-source');
const { TOPICS } = require('../../src/guide/emitter');
const { PROMPT_TOPICS, DESCRIPTIONS } = require('../../src/mcp/prompts');
const { SKILL_TOPICS, TITLES } = require('../../src/init/skill-renderer');
const { SKILL_META } = require('../../src/init/skill-meta');
const hostPlan = require('../../src/init/host-plan');

const EXPECTED = ['generate', 'execute', 'setup', 'repair'];

const ROOT = path.resolve(__dirname, '../..');

// A second copy of the list: an array of two or more topic names, a
// `generate|execute` alternation, or a "generate, execute, setup" sentence.
const NAME = `(?:${EXPECTED.join('|')})`;
const QUOTED = `['"\`]${NAME}['"\`]`;
const COPIES = [
  new RegExp(`\\[\\s*${QUOTED}(?:\\s*,\\s*${QUOTED})+\\s*,?\\s*\\]`, 'g'),
  new RegExp(`\\b${NAME}(?:\\|${NAME})+\\b`, 'g'),
  new RegExp(`\\b${NAME}(?:, ${NAME}){2,}\\b`, 'g'),
];

// Each entry names one line that may spell a list, and why. An entry that
// matches no site fails, so the allowlist cannot outlive what it excuses.
const ALLOWED = [
  {
    file: 'src/init/host-plan.js',
    line: "const PREVIOUS_TOPICS = Object.freeze(['generate', 'execute', 'setup']);",
    reason: 'what 1.x init wrote: `glight migrate` and doctor look for those three only, and it must not grow',
  },
];

function jsFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return jsFiles(full);
    return entry.name.endsWith('.js') ? [full] : [];
  });
}

function copiesIn(source) {
  const code = stripComments(source);
  const lines = source.split('\n');
  return COPIES.flatMap((pattern) =>
    [...code.matchAll(pattern)].map((m) => {
      const number = code.slice(0, m.index).split('\n').length;
      return { number, line: lines[number - 1].trim() };
    }));
}

const sites = jsFiles(path.join(ROOT, 'src')).flatMap((file) => {
  const rel = path.relative(ROOT, file).split(path.sep).join('/');
  return copiesIn(fs.readFileSync(file, 'utf8')).map((site) => ({ file: rel, ...site }));
});

const allowed = (site) => ALLOWED.some((a) => a.file === site.file && a.line === site.line);

describe('the guide topic list has one source', () => {
  test.each([
    ['emitter TOPICS', Object.keys(TOPICS)],
    ['MCP PROMPT_TOPICS', PROMPT_TOPICS],
    ['MCP prompt DESCRIPTIONS', Object.keys(DESCRIPTIONS || {})],
    ['SKILL_TOPICS', SKILL_TOPICS],
    ['skill TITLES', Object.keys(TITLES || {})],
    ['SKILL_META', Object.keys(SKILL_META)],
    ['host plan TOPICS', hostPlan.TOPICS],
  ])('%s is the expected list', (_name, list) => {
    expect(list).toEqual(EXPECTED);
  });

  test('no file under src/ spells the list again', () => {
    expect(sites.filter((s) => !allowed(s)).map((s) => `${s.file}:${s.number}: ${s.line}`)).toEqual([]);
  });

  test.each(ALLOWED)('the allowlisted site in $file still exists', (entry) => {
    expect(entry.reason).toBeTruthy();
    expect(sites.filter((s) => s.file === entry.file && s.line === entry.line)).toHaveLength(1);
  });

  test.each([
    "const A = ['generate', 'execute'];",
    'const A = [\n  "setup",\n  "generate",\n];',
    'x(`(generate|execute|setup)`);',
    "x('Topics: generate, execute, setup.');",
  ])('the matcher flags %j', (source) => {
    expect(copiesIn(source)).not.toEqual([]);
  });

  test('the matcher ignores comments, one name and a per-topic map', () => {
    expect(copiesIn("// ['generate', 'execute']\nconst A = ['execute'];\nconst B = { generate: 1, execute: 2 };")).toEqual([]);
  });
});
