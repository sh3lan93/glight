'use strict';

const fs = require('fs');
const path = require('path');

// The quickstarts teach install → `glight init` → open the agent → generate
// (#576, PRD #571).
//
// Since 3.2, `glight init` creates the `.glight/` workspace itself, and the
// first generate run asks only for the app ID. A quickstart block that still
// runs `glight setup` after `glight init` teaches a step the reader no longer
// needs, and puts it back on the shortest path. `glight setup` stays the
// scripted/CI form, so CI pages are not in this list, and a block that runs
// `glight setup` alone (a CI recipe, the setup guide) is not flagged. The
// README and the quick start must also say that `/glight-setup`, the full
// project analysis, is optional.

const { REPO_ROOT } = require('./docs-corpus');
const { fencedBlocks } = require('./markdown');

const QUICKSTART_PAGES = [
  'README.md',
  'docs/index.md',
  'docs/getting-started/quick-start.md',
  'docs/claude-code-mobile-testing.md',
  'docs/flutter-test-automation.md',
  'docs/react-native-test-automation.md',
  'docs/faq.md',
];

// Pages that must name the optional deep pass.
const OPTIONAL_PASS_PAGES = ['README.md', 'docs/getting-started/quick-start.md'];

const SHELL_LANGS = new Set(['', 'bash', 'sh', 'shell', 'zsh', 'console']);

// `glight init` anywhere on a line (a comment after it is fine).
const INIT = /(?:^|[\s$])(?:glight|npx\s+glight-cli)\s+init\b/;
// A line that runs `glight setup` as a command, not `glight guide setup`.
const SETUP = /^\s*(?:\$\s*)?(?:glight|npx\s+glight-cli)\s+setup\b/;

function readRepo(rel) {
  return fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
}

function shellBlocks(text) {
  return fencedBlocks(text).filter((b) => SHELL_LANGS.has(b.lang));
}

// The `glight setup` lines of every shell block that also runs `glight init`.
function setupAfterInit(text) {
  const hits = [];
  for (const block of shellBlocks(text)) {
    if (!block.lines.some((l) => INIT.test(l))) continue;
    block.lines.forEach((line, i) => {
      if (SETUP.test(line)) hits.push({ line: block.startLine + i, text: line.trim() });
    });
  }
  return hits;
}

function namesOptionalPass(text) {
  return text.split('\n').some((line) => line.includes('/glight-setup') && /\boptional\b/i.test(line));
}

describe('setupAfterInit', () => {
  it('flags a setup line in a block that runs init', () => {
    const md = '```bash\nglight init --agent claude\nglight setup\n```\n';
    expect(setupAfterInit(md)).toEqual([{ line: 3, text: 'glight setup' }]);
  });

  it('flags npx and prompt forms', () => {
    const md = '```sh\n$ npx glight-cli init\n$ npx glight-cli setup\n```\n';
    expect(setupAfterInit(md)).toHaveLength(1);
  });

  it('passes a block that runs setup without init (CI form)', () => {
    expect(setupAfterInit('```bash\nglight setup\nglight run x.json\n```\n')).toEqual([]);
  });

  it('passes `glight guide setup` and a non-shell block', () => {
    expect(setupAfterInit('```bash\nglight init\nglight guide setup\n```\n')).toEqual([]);
    expect(setupAfterInit('```json\n{"a": "glight init; glight setup"}\n```\n')).toEqual([]);
  });
});

describe('quickstarts teach install → init → agent → generate', () => {
  it.each(QUICKSTART_PAGES)('%s has a shell block that runs glight init', (rel) => {
    expect(shellBlocks(readRepo(rel)).some((b) => b.lines.some((l) => INIT.test(l)))).toBe(true);
  });

  it.each(QUICKSTART_PAGES)('%s runs no glight setup after glight init', (rel) => {
    const hits = setupAfterInit(readRepo(rel));
    if (hits.length) {
      throw new Error(
        `${rel} still runs \`glight setup\` in a quickstart block after \`glight init\` (#576):\n` +
          hits.map((h) => `  ${rel}:${h.line}: ${h.text}`).join('\n') +
          `\n\n\`glight init\` creates the workspace since 3.2. Drop the line, and describe ` +
          `\`glight setup\` in prose as the scripted/CI form.`
      );
    }
  });

  it.each(OPTIONAL_PASS_PAGES)('%s names /glight-setup as optional', (rel) => {
    if (!namesOptionalPass(readRepo(rel))) {
      throw new Error(
        `${rel} must say, on one line, that \`/glight-setup\` (the full project analysis) is ` +
          `optional (#576): generate asks only for the app ID.`
      );
    }
  });
});
