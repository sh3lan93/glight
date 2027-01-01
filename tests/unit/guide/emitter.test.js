'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const { emitGuide, emitSchema, emitBootstrap, guideSourceFile } = require('../../../src/guide/emitter');
const { SEMANTIC_ACTIONS } = require('../../../src/device/semantic-press');
const { EXIT } = require('../../../src/output/envelope');
const { guideSource } = require('../../helpers/guide-sources');

const TOPICS = ['generate', 'execute', 'setup', 'repair'];

describe('guide/emitter', () => {
  describe('emitGuide', () => {
    for (const topic of TOPICS) {
      const { name, emit } = guideSource(topic);
      it(`returns non-empty markdown for ${topic} (${name})`, () => {
        const out = emit();
        expect(typeof out).toBe('string');
        expect(out.trim().length).toBeGreaterThan(0);
        expect(out).toContain('glight');
        expect(out).toContain(topic);
      });
    }

    it('needs no options', () => {
      expect(emitGuide('setup')).toContain('glight');
    });

    it('contains no placeholder tokens', () => {
      for (const topic of TOPICS) {
        const { emit } = guideSource(topic);
        expect(emit()).not.toContain('{{');
      }
    });

    it('every topic is now fully ported — no "later slice" stub remains', () => {
      for (const topic of TOPICS) {
        const { emit } = guideSource(topic);
        expect(emit().toLowerCase()).not.toContain('later slice');
      }
    });

    // The topics whose agent writes or replays steps. `repair` proposes an edit
    // to a scenario that already holds its actions, so it need not list them.
    it('the guides that write or replay steps mention every semantic action', () => {
      for (const topic of ['generate', 'execute', 'setup']) {
        const { name, emit } = guideSource(topic);
        expect(name).toBe(`${topic}.md`);
        const out = emit();
        for (const act of SEMANTIC_ACTIONS) {
          expect(out).toContain(act);
        }
      }
    });

    // #555 moved each topic from `<topic>.aware.md` + `<topic>.agnostic.md` to
    // one `<topic>.md`; 3.0 removed the mode that chose between them (#552).
    // tests/lint/guide-single-source.test.js keeps leftover variant files out
    // of src/guide/content/. Fixtures live in a temp dir, never in src/.
    describe('single guide file (#555, #552)', () => {
      const MARK = 'SINGLE-FIXTURE';
      let dir;

      beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-guide-'));
        fs.writeFileSync(path.join(dir, 'execute.md'), `${MARK} glight execute\n`);
      });

      afterEach(() => {
        fs.rmSync(dir, { recursive: true, force: true });
      });

      it('emits <topic>.md, and it is the one source', () => {
        expect(emitGuide('execute', { contentDir: dir })).toContain(MARK);
        expect(guideSourceFile('execute', { contentDir: dir })).toBe(path.join(dir, 'execute.md'));
      });

      it('a mode passed by an old caller changes nothing', () => {
        expect(emitGuide('execute', { mode: 'platform-aware', contentDir: dir })).toBe(
          emitGuide('execute', { contentDir: dir })
        );
      });

      it('defaults to the shipped content directory', () => {
        const file = guideSourceFile('execute');
        expect(file).toBe(path.resolve(__dirname, '../../../src/guide/content/execute.md'));
        expect(fs.existsSync(file)).toBe(true);
      });
    });

    it.each(['nope', 'constructor', '__proto__', 'toString'])('throws on an unknown topic %j', (topic) => {
      expect(() => emitGuide(topic)).toThrow(/unknown guide topic/);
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
