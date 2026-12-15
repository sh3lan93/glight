'use strict';

// The generate topic ships one guide, `generate.md`, emitted in both modes
// (#548). It is the old agnostic guide plus the patterns section the aware
// guide alone carried, rewritten so it names no OS.

const fs = require('fs');
const os = require('os');
const path = require('path');

const { emitGuide, guideSourceFiles } = require('../../../src/guide/emitter');
const { SEMANTIC_ACTIONS } = require('../../../src/device/semantic-press');
const { fencedBlocks, requireSection } = require('../../lint/markdown');

function tmpProject(config) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-gen-'));
  if (config) {
    const dir = path.join(root, '.glight');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(config, null, 2));
  }
  return root;
}

const MCP_TOOL = /\bmobile_[a-z_]+/;
const MODES = ['platform-aware', 'platform-agnostic'];

const section = (out, heading) => requireSection(out, heading, 'generate.md');

describe('generate guide — one file', () => {
  it('is emitted from generate.md alone', () => {
    const files = guideSourceFiles('generate').map((s) => path.basename(s.file));
    expect(files).toEqual(['generate.md']);
  });

  it('emits the same text in both modes', () => {
    expect(emitGuide('generate', { mode: 'platform-aware' })).toBe(emitGuide('generate', { mode: 'platform-agnostic' }));
  });
});

describe('generate guide — content', () => {
  let out;
  beforeAll(() => {
    out = emitGuide('generate', { mode: 'platform-agnostic' });
  });

  it('is titled without a mode', () => {
    expect(out.split('\n')[0]).toBe('# Guide: generate');
  });

  it('keeps the QA Recorder persona and its observer traits', () => {
    expect(out).toMatch(/Persona: QA Recorder/);
    expect(out).toMatch(/Observer Traits/);
    expect(out).toMatch(/Regression Spotter/);
    expect(out).toMatch(/State Detective/);
  });

  it('uses the glight verb vocabulary', () => {
    for (const verb of ['elements', 'tap', 'type', 'swipe', 'press', 'screenshot', 'devices', 'schema scenario']) {
      expect(out).toContain(`glight ${verb}`);
    }
  });

  describe('patterns section', () => {
    it('has Implementation Logic with its two subsections', () => {
      expect(out).toContain('\n## Implementation Logic\n');
      expect(out).toContain('\n### Main Generation Flow\n');
      expect(out).toContain('\n### Detecting and Encoding Patterns\n');
    });

    it('encodes each of the seven patterns', () => {
      const patterns = section(out, '### Detecting and Encoding Patterns');
      const expected = {
        'dynamic waits': /\*\*Dynamic waits\*\*[\s\S]*wait_for_loading_complete/,
        optional: /\*\*Optional steps\*\*[\s\S]*optional: true/,
        conditional: /\*\*Conditional steps\*\*[\s\S]*condition:/,
        retry: /\*\*Retry steps\*\*[\s\S]*retry_policy/,
        'data capture': /\*\*Data capture steps\*\*[\s\S]*capture_to/,
        target_pattern: /\*\*Dynamic element text matching\*\*[\s\S]*target_pattern/,
        'nested sub-flows': /\*\*Nested conditional sub-flows\*\*[\s\S]*sub_steps/,
      };
      const missing = Object.entries(expected).filter(([, re]) => !re.test(patterns)).map(([name]) => name);
      expect(missing).toEqual([]);
    });

    it('gives a conditional example glight run can decide, and says which properties it decides', () => {
      const patterns = section(out, '### Detecting and Encoding Patterns');
      expect(patterns).toContain('property: "orientation"');
      expect(patterns).not.toContain('api_level');
      expect(patterns).toMatch(/`platform` and `orientation`/);
      expect(patterns).toContain('incomplete');
    });

    it('maps back, keyboard, permission and clear-field steps to the semantic actions in the generation flow', () => {
      const flow = section(out, '### Main Generation Flow');
      expect(flow).toMatch(/semantic action/);
      expect(flow).not.toContain('press_button');
    });

    it('points the replay advice at the patterns section for the field syntax', () => {
      const replay = section(out, '### Scenarios that replay unattended');
      expect(replay).toContain('"Detecting and Encoding Patterns"');
    });
  });

  describe('scenario rules', () => {
    it('tells the agent to set `platform`, naming cross-platform and glight schema scenario', () => {
      const save = section(out, '### 6. Save Scenario');
      const line = save.split('\n').find((l) => l.includes('`platform`'));
      expect(line).toBeDefined();
      expect(line).toContain('`cross-platform`');
      expect(line).toContain('`glight schema scenario`');
    });

    it('ports the metadata rule and assertions by step name', () => {
      const save = section(out, '### 6. Save Scenario');
      expect(save).toContain('default_environment');
      expect(save).toMatch(/device_model/);
      expect(save).toMatch(/Assertions reference steps by name/);
    });

    it('has no `mode` key in any JSON example', () => {
      const blocks = fencedBlocks(out).filter((b) => b.lang === 'json');
      expect(blocks.length).toBeGreaterThan(0);
      const withMode = blocks.map((b) => JSON.parse(b.lines.join('\n'))).filter((d) => Object.hasOwn(d, 'mode'));
      expect(withMode).toEqual([]);
    });
  });

  describe('step translation table', () => {
    const rows = () => section(out, '### 4. Step Translation Guide').split('\n').filter((l) => l.startsWith('|'));

    it('lists all five semantic actions', () => {
      const table = rows().join('\n');
      for (const act of SEMANTIC_ACTIONS) {
        expect(table).toContain(`glight press ${act}`);
      }
    });

    it('maps no back, keyboard, permission or clear step to press_button', () => {
      const bad = rows().filter((r) => /back|keyboard|permission|clear/i.test(r) && r.includes('press_button'));
      expect(bad).toEqual([]);
      expect(rows().join('\n')).not.toContain('press_button');
    });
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

describe('generate guide — project context', () => {
  it('fills framework, app package, architecture, platform details, build system and environments from config', () => {
    const root = tmpProject({
      mode: 'platform-agnostic',
      project_name: 'PaymentsApp',
      framework: 'flutter',
      android_package: 'com.acme.payments',
      architecture: 'Clean architecture with BLoC',
      platform_details: 'Phones only, portrait',
      build_system: 'Gradle and CocoaPods',
      environments: ['staging', 'production'],
    });
    for (const mode of MODES) {
      const ctx = section(emitGuide('generate', { mode, projectRoot: root }), '## Project Context');
      expect(ctx).toContain('PaymentsApp');
      expect(ctx).toContain('**Framework:** flutter');
      expect(ctx).toContain('**App Package:** com.acme.payments');
      expect(ctx).toContain('**Architecture:** Clean architecture with BLoC');
      expect(ctx).toContain('**Platform details:** Phones only, portrait');
      expect(ctx).toContain('**Build System:** Gradle and CocoaPods');
      expect(ctx).toContain('**Environments:** staging, production');
      expect(ctx).not.toContain('{{');
    }
  });
});

describe('generate guide — pre-flight uninstall names the app identifier per device', () => {
  // A cross-platform app has one identifier per platform; the uninstall line
  // must not bake in whichever one {{app_package}} resolves first.
  it('points at both config keys and not at one resolved id', () => {
    const root = tmpProject({ android_package: 'com.acme.droid', ios_bundle_id: 'com.acme.apple' });
    for (const mode of MODES) {
      const preflight = section(emitGuide('generate', { mode, projectRoot: root }), '### 1. Pre-flight');
      const line = preflight.split('\n').find((l) => l.includes('glight uninstall'));
      expect(line).toContain('`android_package` / `ios_bundle_id`');
      expect(line).not.toContain('com.acme.droid');
      expect(line).not.toContain('com.acme.apple');
    }
  });
});

describe('generate guide — hidden workspace', () => {
  for (const mode of MODES) {
    it(`${mode} names .glight/ and never the bare name`, () => {
      const out = emitGuide('generate', { mode });
      expect(out).toContain('.glight/scenarios/');
      expect(out).not.toMatch(/(^|[^.\w])mobile-automator\//m);
    });
  }
});
