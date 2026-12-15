'use strict';

// #547: setup is one guide, `setup.md`, emitted in every mode. It keeps the
// agnostic guide's portable sections and ports the project discovery the aware
// guide had (framework, environments, app identifiers, platform details, build
// system, architecture) without naming an OS.

const { emitGuide } = require('../../../src/guide/emitter');
const { guideSources } = require('../../helpers/guide-sources');
const { headings, requireSection } = require('../../lint/markdown');

const MCP_TOOL = /\bmobile_[a-z_]+/;
const FRAMEWORKS = ['flutter', 'react-native', 'compose-multiplatform', 'kotlin-multiplatform', 'native'];

// The section whose numbered heading reads `## <n>. <title>`, found by title.
function section(out, title) {
  const found = headings(out).find((h) => h.level === 2 && h.text.replace(/^\d+\. /, '') === title);
  return requireSection(out, found ? `## ${found.text}` : `## ${title}`, 'setup.md');
}

describe('setup guide — one source for every mode (#547)', () => {
  it('is a single setup.md', () => {
    const sources = guideSources('setup');
    expect(sources.map((s) => [s.name, s.variant])).toEqual([['setup.md', 'single']]);
  });

  it('emits byte-identical text in aware and agnostic mode', () => {
    expect(emitGuide('setup', { mode: 'platform-aware' }))
      .toBe(emitGuide('setup', { mode: 'platform-agnostic' }));
  });
});

describe('setup guide — content', () => {
  let out;
  beforeAll(() => {
    out = emitGuide('setup', { mode: 'platform-agnostic' });
  });

  it('frames the guide as project analysis that completes the already-scaffolded workspace', () => {
    expect(out).toMatch(/^# Guide: setup\n/);
    expect(out).toMatch(/analy[sz]e|analysis|inspect/i);
    expect(out).toMatch(/glight setup/);
  });

  it('numbers its sections in order', () => {
    const numbers = headings(out)
      .filter((h) => h.level === 2 && /^\d+\. /.test(h.text))
      .map((h) => Number(h.text.split('.')[0]));
    expect(numbers.length).toBeGreaterThan(0);
    expect(numbers).toEqual(numbers.map((_, i) => i + 1));
  });

  it.each([
    'project_name', 'framework', 'android_package', 'ios_bundle_id', 'environments',
    'platform_details', 'build_system', 'architecture', 'business_domain',
    'business_critical_paths', 'loading_indicators', 'protected_directories',
  ])('persists %s with glight config set', (key) => {
    expect(out).toContain(`glight config set ${key} `);
  });

  describe('framework detection', () => {
    let body;
    beforeAll(() => {
      body = section(out, 'Detect the framework');
    });

    it('lists the five suggested framework values', () => {
      for (const value of FRAMEWORKS) expect(body).toContain(`\`${value}\``);
    });

    it('persists the framework with glight config set', () => {
      expect(body).toContain('glight config set framework <value>');
    });

    it('checks Compose Multiplatform before Kotlin Multiplatform', () => {
      const cmp = body.indexOf('**Compose Multiplatform**');
      const kmp = body.indexOf('**Kotlin Multiplatform**');
      expect(cmp).toBeGreaterThan(-1);
      expect(kmp).toBeGreaterThan(-1);
      expect(cmp).toBeLessThan(kmp);
    });

    it('asks the user when nothing matches, and accepts any framework they name', () => {
      expect(body).toMatch(/If none match, ask the user/);
      expect(body).toMatch(/free string/);
    });
  });

  describe('build environments', () => {
    let body;
    beforeAll(() => {
      body = section(out, 'Discover build environments and flavors');
    });

    it('covers flavors, schemes, dart-define and env files', () => {
      expect(body).toMatch(/productFlavors/);
      expect(body).toMatch(/buildTypes/);
      expect(body).toMatch(/\.xcscheme/);
      expect(body).toMatch(/--dart-define/);
      expect(body).toMatch(/react-native-config/);
    });

    it('asks the user when none are found and does not default them', () => {
      expect(body).toMatch(/If none are found, ask the user/);
      expect(body).toMatch(/leave `environments` unset/);
      expect(out).not.toMatch(/default to/i);
      expect(out).not.toMatch(/production, staging, development/);
    });
  });

  it('reads the app identifiers from the build files', () => {
    const body = section(out, 'Project basics');
    expect(body).toMatch(/applicationId/);
    expect(body).toMatch(/PRODUCT_BUNDLE_IDENTIFIER/);
    expect(body).toMatch(/CFBundleIdentifier/);
  });

  it('captures platform details, build system and architecture', () => {
    const body = section(out, 'Platform details, build system and architecture');
    expect(body).toMatch(/minSdk/);
    expect(body).toMatch(/deployment target/);
    expect(body).toMatch(/glight config set platform_details /);
    expect(body).toMatch(/glight config set build_system /);
    expect(body).toMatch(/glight config set architecture /);
  });

  it('never writes platform, build_command or automation_extras', () => {
    expect(out).not.toMatch(/glight config set platform /);
    expect(out).not.toMatch(/glight config set platform\b(?!_)/);
    expect(out).not.toMatch(/build_command/);
    expect(out).not.toMatch(/automation_extras/);
  });

  it('frames loading indicators as plain-English descriptions', () => {
    expect(out).toMatch(/plain English|plain-English/i);
  });

  it('contains no leaked mobile_* tool name', () => {
    expect(out).not.toMatch(MCP_TOOL);
  });

  it('contains no surviving {{ placeholder token', () => {
    expect(out).not.toContain('{{');
  });

  it('contains no leftover Gemini framing or ask_user tool', () => {
    expect(out).not.toMatch(/Gemini/);
    expect(out).not.toMatch(/ask_user/);
    expect(out).not.toMatch(/\.gemini\//);
    expect(out).not.toMatch(/GEMINI\.md/);
  });
});

describe('setup guide — prebuilt app only (#424)', () => {
  it('covers a project with only a built app', () => {
    const out = emitGuide('setup', { mode: 'platform-agnostic' });
    const body = requireSection(out, '## Prebuilt app only (no source)', 'setup.md');
    expect(body).toContain('glight install <path>');
    expect(body).toContain('glight launch <appId>');
    expect(body).toContain('glight elements');
    expect(body).toContain('glight config set protected_directories "[]"');
    expect(body).not.toMatch(/config unset/);
  });
});
