'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const { emitGuide, emitSchema, emitBootstrap, guideSourceFiles } = require('../../../src/guide/emitter');
const { SEMANTIC_ACTIONS } = require('../../../src/device/semantic-press');
const { EXIT } = require('../../../src/output/envelope');
const { guideSources } = require('../../helpers/guide-sources');

const TOPICS = ['generate', 'execute', 'setup'];
const MODES = ['platform-aware', 'platform-agnostic'];

describe('guide/emitter', () => {
  describe('emitGuide', () => {
    for (const topic of TOPICS) {
      for (const { name, emit } of guideSources(topic)) {
        it(`returns non-empty markdown for ${topic} (${name})`, () => {
          const out = emit();
          expect(typeof out).toBe('string');
          expect(out.trim().length).toBeGreaterThan(0);
          expect(out).toContain('glight');
          expect(out).toContain(topic);
        });
      }
    }

    it('defaults mode to platform-aware', () => {
      expect(emitGuide('setup')).toContain('glight');
    });

    it('contains no placeholder tokens', () => {
      for (const topic of TOPICS) {
        for (const { emit } of guideSources(topic)) {
          expect(emit()).not.toContain('{{');
        }
      }
    });

    it('every topic is now fully ported — no "later slice" stub remains', () => {
      for (const topic of TOPICS) {
        for (const { emit } of guideSources(topic)) {
          expect(emit().toLowerCase()).not.toContain('later slice');
        }
      }
    });

    it('every non-aware guide source mentions every semantic action', () => {
      for (const topic of TOPICS) {
        const sources = guideSources(topic).filter((s) => s.variant !== 'aware');
        expect(sources).toHaveLength(1);
        for (const { emit } of sources) {
          const out = emit();
          for (const act of SEMANTIC_ACTIONS) {
            expect(out).toContain(act);
          }
        }
      }
    });

    // #555: a topic moves from `<topic>.aware.md` + `<topic>.agnostic.md` to one
    // `<topic>.md`, emitted in every mode. Both shapes at once are refused, so a
    // leftover variant file cannot ship unchecked. Fixtures live in a temp dir,
    // never in src/.
    describe('single guide file (#555)', () => {
      const MARK = { single: 'SINGLE-FIXTURE', aware: 'AWARE-FIXTURE', agnostic: 'AGNOSTIC-FIXTURE' };
      let dir;

      beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-guide-'));
        fs.writeFileSync(path.join(dir, 'execute.aware.md'), `${MARK.aware} glight execute\n`);
        fs.writeFileSync(path.join(dir, 'execute.agnostic.md'), `${MARK.agnostic} glight execute\n`);
      });

      afterEach(() => {
        fs.rmSync(dir, { recursive: true, force: true });
      });

      it('without <topic>.md, each mode emits its own variant', () => {
        expect(emitGuide('execute', { mode: 'platform-aware', contentDir: dir })).toContain(MARK.aware);
        expect(emitGuide('execute', { mode: 'platform-agnostic', contentDir: dir })).toContain(MARK.agnostic);
        expect(guideSourceFiles('execute', { contentDir: dir })).toEqual([
          { variant: 'aware', file: path.join(dir, 'execute.aware.md'), modes: ['platform-aware'] },
          { variant: 'agnostic', file: path.join(dir, 'execute.agnostic.md'), modes: ['platform-agnostic'] },
        ]);
      });

      it('with <topic>.md, both modes emit it', () => {
        fs.rmSync(path.join(dir, 'execute.aware.md'));
        fs.rmSync(path.join(dir, 'execute.agnostic.md'));
        fs.writeFileSync(path.join(dir, 'execute.md'), `${MARK.single} glight execute\n`);
        for (const mode of MODES) {
          expect(emitGuide('execute', { mode, contentDir: dir })).toContain(MARK.single);
        }
        expect(guideSourceFiles('execute', { contentDir: dir })).toEqual([
          { variant: 'single', file: path.join(dir, 'execute.md'), modes: ['platform-agnostic', 'platform-aware'] },
        ]);
      });

      it.each(['execute.aware.md', 'execute.agnostic.md'])('refuses <topic>.md next to a leftover %s', (leftover) => {
        const other = leftover === 'execute.aware.md' ? 'execute.agnostic.md' : 'execute.aware.md';
        fs.rmSync(path.join(dir, other));
        fs.writeFileSync(path.join(dir, 'execute.md'), `${MARK.single} glight execute\n`);
        expect(() => guideSourceFiles('execute', { contentDir: dir })).toThrow(`execute.md exists, so delete ${leftover}`);
        expect(() => emitGuide('execute', { mode: 'platform-agnostic', contentDir: dir })).toThrow(/so delete/);
      });

      it('defaults to the shipped content directory', () => {
        const files = guideSourceFiles('execute');
        expect(files.length).toBeGreaterThan(0);
        for (const { file } of files) {
          expect(path.dirname(file)).toBe(path.resolve(__dirname, '../../../src/guide/content'));
          expect(fs.existsSync(file)).toBe(true);
        }
      });
    });

    it.each(['nope', 'constructor', '__proto__', 'toString'])('throws on an unknown topic %j', (topic) => {
      expect(() => emitGuide(topic, { mode: 'platform-aware' })).toThrow(/unknown guide topic/);
    });
  });

  describe('emitSchema', () => {
    it('emitSchema(scenario) parses as JSON', () => {
      const s = emitSchema('scenario');
      expect(() => JSON.parse(s)).not.toThrow();
    });

    it('emitSchema(result) parses as JSON', () => {
      const s = emitSchema('result');
      expect(() => JSON.parse(s)).not.toThrow();
    });

    it('emitSchema(subscenario) parses as JSON and names the scenario schema it $refs', () => {
      const s = emitSchema('subscenario');
      const parsed = JSON.parse(s);
      expect(parsed.properties.steps.$ref).toBe('scenario_schema.json#/properties/steps');
    });

    it.each(['bogus', 'constructor', '__proto__', 'toString'])('throws on an unknown schema name %j', (name) => {
      expect(() => emitSchema(name)).toThrow(/unknown schema name/);
    });
  });

  describe('emitBootstrap', () => {
    it('contains the verb list', () => {
      const out = emitBootstrap();
      for (const verb of [
        'elements', 'tap', 'long-press', 'double-tap', 'type', 'swipe', 'press',
        'launch', 'install', 'uninstall', 'open-url', 'orientation', 'screenshot',
        'assert', 'validate', 'result', 'setup', 'config', 'guide', 'schema',
      ]) {
        expect(out).toContain(verb);
      }
    });

    // `glight run` is where execution starts (#284); a verb missing from the
    // map is undiscoverable by an agent that reads only the bootstrap.
    it('lists the unattended runner with its four outcome exit codes', () => {
      const line = emitBootstrap().split('\n').find((l) => l.startsWith('- `glight run` — '));
      expect(line).toBeDefined();
      expect(line).toContain(`exit ${EXIT.OK} passed, ${EXIT.TEST_FAILED} test_failed, ${EXIT.INCOMPLETE} incomplete, ${EXIT.DEVICE} no verdict: an engine timeout or a device failure)`);
    });

    it('states the invariants', () => {
      const out = emitBootstrap().toLowerCase();
      expect(out).toContain('glight guide');
      expect(out).toContain('envelope');
    });

    it('contains no placeholder tokens or leaked mcp tool names', () => {
      const out = emitBootstrap();
      expect(out).not.toContain('{{');
      expect(out).not.toMatch(/\bmobile_[a-z_]+/);
    });
  });
});
