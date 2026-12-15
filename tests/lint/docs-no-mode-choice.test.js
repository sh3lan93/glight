'use strict';

const fs = require('fs');
const path = require('path');

// No shipping doc presents a workspace mode choice (#554, PRD #546).
//
// 3.0 removed the workspace mode: `glight setup --mode`, the `mode` config key
// and its values `platform-aware` / `platform-agnostic` are gone, and every
// workspace has one behaviour. A doc that still tells a reader to pick a mode,
// pass `--mode` or set `"mode":` describes a CLI that no longer exists, and the
// reader's command fails `invalid_input`. This guard fails on any line of the
// shipping-doc corpus (`shippingDocs()`, which already leaves out CHANGELOG.md
// and docs/plans/) that names one, outside the files below that record the
// removal itself.

const { REPO_ROOT, shippingDocs } = require('./docs-corpus');

// A line that presents or names a mode choice. Case-insensitive; the
// `agnostic mode` rule also covers "platform-agnostic mode". `--mode` counts
// only after `setup` or before a mode value, because `scripts/version-gate.js`
// has an unrelated `--mode pr|tag` that the release docs name.
const MODE_PATTERNS = [
  /\bsetup\s+\[?--mode\b/i,
  /--mode[\s=]+["'`]?(?:aware|agnostic|platform-)/i,
  /platform-aware/i,
  /\baware mode\b/i,
  /\bagnostic mode\b/i,
  /"mode"\s*:/i,
];

// Whole files allowed to name the removed mode, each because recording the
// removal is its job.
const ALLOWED = new Set([
  // The stability page names every surface 3.0 removed, as an exception.
  'docs/reference/stability.md',
  // The 2.0 upgrade guide is a record of the 1.x to 2.0 move.
  'docs/guides/upgrade-to-2.md',
  // The 3.0 upgrade guide tells a 2.x user what to drop.
  'docs/guides/upgrade-to-3.md',
  // The Notesnook case study is pinned to a 2.x release and its workflow
  // still passes `setup --mode` (#552).
  'case-study/notesnook/README.md',
  // The case study's authoring log is a dated record of authoring on 0.43.6.
  'case-study/notesnook/authoring-log.md',
  // The lint guide describes the guards, which spell what they ban.
  'tests/lint/CLAUDE.md',
]);

function namesModeChoice(line) {
  return MODE_PATTERNS.some((re) => re.test(line));
}

describe('namesModeChoice', () => {
  const bad = [
    'glight setup --mode platform-agnostic',
    'glight setup --mode=platform-aware',
    '| `glight setup [--mode aware\\|agnostic]` | Scaffold `.glight/` |',
    'passes `--mode agnostic` for versions below 3.0.0',
    'Choose `platform-aware` for single-OS apps.',
    'In aware mode the guide names the OS.',
    'Platform-agnostic mode maps gestures to semantic actions.',
    'In Agnostic Mode, back is `press_back`.',
    '  "mode": "platform-agnostic",',
    '{"mode":"platform-aware"}',
  ];
  it.each(bad)('flags %j', (line) => {
    expect(namesModeChoice(line)).toBe(true);
  });

  const clean = [
    'glight setup',
    'Gestures are recorded as the semantic actions (`press_back`, `clear_text`).',
    'Flutter, React Native and Compose Multiplatform apps are platform-agnostic by nature.',
    'dark mode: reference was light',
    'Set `"platform": "cross-platform"` for a shared scenario.',
    'the failure mode of the daemon',
    '--model is not an option',
    'It first runs `node scripts/version-gate.js <version> --mode tag`',
    'It runs in `version-check.yml` (`--mode pr`)',
  ];
  it.each(clean)('passes %j', (line) => {
    expect(namesModeChoice(line)).toBe(false);
  });
});

describe('shipping docs present no workspace mode choice', () => {
  const files = shippingDocs();

  it('finds docs to scan', () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it('every allowlisted file exists', () => {
    for (const rel of ALLOWED) {
      expect(fs.existsSync(path.join(REPO_ROOT, rel))).toBe(true);
    }
  });

  it('no doc names --mode, platform-aware, aware/agnostic mode or a "mode": key', () => {
    const offenders = [];
    for (const rel of files) {
      if (ALLOWED.has(rel)) continue;
      const lines = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8').split('\n');
      lines.forEach((line, i) => {
        if (namesModeChoice(line)) offenders.push(`${rel}:${i + 1}: ${line.trim()}`);
      });
    }
    if (offenders.length) {
      throw new Error(
        `Shipping docs still present the workspace mode that 3.0 removed (#554):\n` +
          offenders.map((o) => `  ${o}`).join('\n') +
          `\n\nDescribe the single behaviour instead. Only the files that record the removal, ` +
          `such as the stability page and the upgrade guides, may name the removed mode ` +
          `(ALLOWED in tests/lint/docs-no-mode-choice.test.js).`
      );
    }
  });
});
