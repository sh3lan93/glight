'use strict';

// Search results cut a page title at about 60 characters and a meta
// description at about 160 (#566, Google's SEO Starter Guide). This guard
// computes, for every page the docs site publishes, the <title> and the
// <meta name="description"> the build renders, and fails when one goes over.
//
// It reads the sources, not a built site, so it mirrors how the build picks
// each value:
//
//  - title: mkdocs-material's `htmltitle` block renders
//    "<page title> - <site_name>". The page title is the front-matter `title`;
//    without one, MkDocs takes the nav title from mkdocs.yml, then the first
//    `# ` heading. The home page with no front-matter title renders site_name
//    alone.
//  - description: the front-matter `description`, else mkdocs.yml
//    `site_description` — which is also what the 404 page renders, so it is
//    held to the same limit.
//
// The pages are the markdown files under docs/ that mkdocs.yml `exclude_docs`
// does not drop (read from mkdocs.yml, never restated here).
//
// It also pins `extra.author`, which reaches every page's JSON-LD `author`
// (scripts/mkdocs_hooks/structured_data.py), off the project's first name,
// and holds package.json `author` (shown on the npm page) to the same value (#567).

const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');

const { REPO_ROOT, repoFiles } = require('./docs-corpus');
const { headings } = require('./markdown');

const TITLE_MAX = 60;
const DESCRIPTION_MAX = 160;
const OLD_AUTHOR = 'Mobile QA Skills Contributors';

const config = yaml.load(fs.readFileSync(path.join(REPO_ROOT, 'mkdocs.yml'), 'utf8'));
const DOCS_DIR = config.docs_dir || 'docs';

// `exclude_docs` is gitignore-style and relative to docs_dir. The patterns in
// use are a directory (`plans/`) or a file name (`zoom-out-gaps.md`); anything
// else fails loudly so this reader is extended rather than silently wrong.
function excludePatterns() {
  return String(config.exclude_docs || '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
    .map((p) => {
      if (/[*?[!]/.test(p)) {
        throw new Error(`docs-seo-limits: exclude_docs pattern "${p}" needs glob support here`);
      }
      return p;
    });
}

function isExcluded(rel) {
  return excludePatterns().some((p) => {
    if (p.endsWith('/')) {
      const dir = p.replace(/^\//, '');
      return p.startsWith('/') ? rel.startsWith(dir) : rel.startsWith(dir) || rel.includes(`/${dir}`);
    }
    return p.startsWith('/') ? rel === p.slice(1) : rel === p || rel.endsWith(`/${p}`);
  });
}

function publishedPages() {
  const prefix = `${DOCS_DIR}/`;
  return repoFiles(`${DOCS_DIR}/*.md`, `${DOCS_DIR}/**/*.md`)
    .map((f) => f.slice(prefix.length))
    .filter((rel) => !isExcluded(rel));
}

// nav entries are `{ Title: path }` or `{ Section: [ ...entries ] }`.
function navTitles(entries, out = new Map()) {
  for (const entry of entries || []) {
    if (typeof entry !== 'object' || entry === null) continue;
    for (const [title, target] of Object.entries(entry)) {
      if (Array.isArray(target)) navTitles(target, out);
      else if (typeof target === 'string') out.set(target, title);
    }
  }
  return out;
}

function frontMatter(source) {
  const m = source.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
  return { meta: m ? yaml.load(m[1]) || {} : {}, body: m ? source.slice(m[0].length) : source };
}

// Fence-aware, so a shell comment in a code block is not read as the title.
function firstHeading(body) {
  const h1 = headings(body).find((h) => h.level === 1);
  return h1 ? h1.text.replace(/`/g, '').trim() : null;
}

function rendered(rel, nav) {
  const { meta, body } = frontMatter(fs.readFileSync(path.join(REPO_ROOT, DOCS_DIR, rel), 'utf8'));
  let title;
  if (meta.title) title = `${meta.title} - ${config.site_name}`;
  else if (rel === 'index.md') title = config.site_name;
  else {
    const pageTitle = nav.get(rel) || firstHeading(body);
    title = pageTitle ? `${pageTitle} - ${config.site_name}` : config.site_name;
  }
  return { title, description: meta.description || config.site_description };
}

describe('docs SEO limits (#566)', () => {
  const nav = navTitles(config.nav);
  const pages = publishedPages().map((rel) => ({ rel, ...rendered(rel, nav) }));

  test('finds the published pages (an empty corpus would pass every limit)', () => {
    expect(pages.length).toBeGreaterThanOrEqual(40);
    expect(pages.map((p) => p.rel)).toContain('index.md');
    expect(pages.some((p) => p.rel.startsWith('plans/'))).toBe(false);
  });

  test(`every rendered <title> is ${TITLE_MAX} characters or less`, () => {
    const over = pages
      .filter((p) => p.title.length > TITLE_MAX)
      .map((p) => `docs/${p.rel}: ${p.title.length} "${p.title}"`);
    expect(over).toEqual([]);
  });

  test(`every meta description is ${DESCRIPTION_MAX} characters or less`, () => {
    const over = pages
      .filter((p) => p.description.length > DESCRIPTION_MAX)
      .map((p) => `docs/${p.rel}: ${p.description.length}`);
    expect(over).toEqual([]);
  });

  test(`site_description (the fallback, and the 404 page's) is ${DESCRIPTION_MAX} characters or less`, () => {
    expect(config.site_description.length).toBeLessThanOrEqual(DESCRIPTION_MAX);
  });

  test('extra.author is not the old project name', () => {
    expect(config.extra.author).toBeTruthy();
    expect(config.extra.author).not.toBe(OLD_AUTHOR);
  });

  test('package.json author matches extra.author (#567)', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
    expect(pkg.author).toBe(config.extra.author);
  });
});
