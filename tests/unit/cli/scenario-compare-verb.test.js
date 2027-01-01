'use strict';

// `glight scenario compare <before> <after>` (#620): loads both files with
// validate's loader, refuses a kind mix, an invalid file and a duplicate id,
// and returns the diff of the authored documents (src/scenario/compare.js).
// Read-only, no device, exit 0 whether or not anything changed.

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { buildProgram, handleValidate } = require('../../../src/cli');
const { handleScenarioCompare } = require('../../../src/cli');
const { createValidators } = require('../../../src/scenario/validator');
const { exitCodeFor } = require('../../../src/output/envelope');
const { renderCompareHuman } = require('../../../src/output/compare-human');

const validators = createValidators();

let root;
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'glight-compare-')));
  fs.mkdirSync(path.join(root, '.glight', 'subscenarios'), { recursive: true });
  fs.writeFileSync(path.join(root, '.glight', 'config.json'), '{}');
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const step = (id, extra = {}) => ({ id, action: 'tap', target: id, description: id, ...extra });
const assertion = (id, afterStep) => ({ id, after_step: afterStep, type: 'element_exists', description: id, target: 'Total' });

const scenario = (steps, assertions = [], extra = {}) => ({
  $schema_version: '2.2',
  scenario_id: 'checkout',
  name: 'Checkout',
  description: 'd',
  platform: 'android',
  app_package: 'com.example.app',
  metadata: { app_version: 'debug', environment: 'ci' },
  steps,
  assertions,
  ...extra,
});
const sub = (id, steps, assertions = []) => ({ $schema_version: '2.2', subscenario_id: id, steps, assertions });

function write(rel, doc) {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof doc === 'string' ? doc : JSON.stringify(doc, null, 2));
  return file;
}

const compare = (before, after, projectRoot = root) => handleScenarioCompare({ validators, projectRoot }, before, after);

const BASE = () => scenario([step('open_cart'), step('tap_save'), step('tap_pay')], [assertion('assert_total', 'tap_pay')]);

// One invocation through the registered command, with a device factory that
// must never be called.
async function cli(args, { workspace } = {}) {
  const emitted = [];
  const factory = jest.fn(async () => {
    throw new Error('compare must not reach a device');
  });
  await buildProgram({
    cwd: root,
    workspace: workspace || { kind: 'found', root, searched: [root] },
    deviceBridgeFactory: factory,
    emit: (r, human) => emitted.push({ ...r, human }),
    platform: 'darwin',
  }).parseAsync(['node', 'glight', 'scenario', 'compare', ...args]);
  expect(emitted).toHaveLength(1);
  return { r: emitted[0], factory };
}

describe('S1: identical files', () => {
  test('three empty lists, the kind, no hint, exit 0', () => {
    const a = write('a.json', BASE());
    const b = write('b.json', JSON.stringify(BASE()));
    const { envelope, exitKind } = compare(a, b);
    expect(exitKind).toBe('ok');
    expect(exitCodeFor(exitKind)).toBe(0);
    expect(envelope).toMatchObject({
      ok: true, data: { kind: 'scenario', steps_changed: [], checks_changed: [], checks_added: [] },
    });
    expect(envelope.hint == null).toBe(true);
  });

  test('through the command, --human says nothing changed', async () => {
    const a = write('a.json', BASE());
    const { r, factory } = await cli([a, a, '--human']);
    expect(r.exitKind).toBe('ok');
    expect(r.human).toBe(true);
    expect(r.renderHuman).toBe(renderCompareHuman);
    expect(r.renderHuman(r.envelope)).toBe('no changes');
    expect(factory).not.toHaveBeenCalled();
  });
});

describe('S10, S21: changes, read-only and no device', () => {
  test('changes in both lists, exit 0, both files untouched, no device factory called', async () => {
    const before = BASE();
    const after = BASE();
    after.steps[1].target = 'Save changes';
    after.steps[2].optional = true;
    after.assertions.push(assertion('assert_banner', 'open_cart'));
    const a = write('before.json', before);
    const b = write('after.json', after);
    const stamp = (f) => ({ sha: crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex'), mtime: fs.statSync(f).mtimeMs });
    const was = [stamp(a), stamp(b)];

    const { r, factory } = await cli([a, b]);
    expect(factory).not.toHaveBeenCalled();
    expect(r.exitKind).toBe('ok');
    expect(r.envelope.data).toEqual({
      kind: 'scenario',
      steps_changed: [
        { step_id: 'tap_save', parent_id: null, change: 'edited', fields: ['target'] },
        { step_id: 'tap_pay', parent_id: null, change: 'edited', fields: ['optional'] },
      ],
      checks_changed: [{ step_id: 'tap_pay', parent_id: null, assertion_id: null, change: 'easier_to_skip', fields: ['optional'] }],
      checks_added: [{ assertion_id: 'assert_banner' }],
    });
    expect(r.envelope.hint).toBe('2 step change(s), 1 check change(s), 1 check(s) added');
    expect([stamp(a), stamp(b)]).toEqual(was);

    const text = renderCompareHuman(r.envelope);
    expect(text).toContain('Steps changed:');
    expect(text).toContain('Checks changed:');
    expect(text).toContain('Checks added:');
    const [changedPart, addedPart] = text.split('Checks added:');
    expect(changedPart).not.toContain('assert_banner');
    expect(addedPart).toContain('assert_banner');
    expect(text).toContain('tap_pay');
  });
});

describe('S18: two subscenario files', () => {
  test('the same rules, kind subscenario', async () => {
    const before = sub('login', [step('type_email'), step('tap_sign_in'), step('dismiss_promo')], [assertion('signed_in', 'tap_sign_in')]);
    const after = sub('login', [step('type_email', { target: 'Email address' }), step('tap_sign_in'), step('dismiss_promo', { optional: true })]);
    const a = write('before/login.json', before);
    const b = write('after/login.json', after);
    const { r } = await cli([a, b]);
    expect(r.exitKind).toBe('ok');
    expect(r.envelope.data.kind).toBe('subscenario');
    expect(r.envelope.data.steps_changed.map((e) => [e.step_id, e.change])).toEqual([['type_email', 'edited'], ['dismiss_promo', 'edited']]);
    expect(r.envelope.data.checks_changed.map((e) => [e.step_id || e.assertion_id, e.change])).toEqual([
      ['dismiss_promo', 'easier_to_skip'], ['signed_in', 'removed'],
    ]);
  });
});

describe('S19: a scenario against a subscenario is refused', () => {
  test.each([
    ['scenario then subscenario', 'scenario', 'subscenario'],
    ['subscenario then scenario', 'subscenario', 'scenario'],
  ])('%s', (_label, first, second) => {
    const files = {
      scenario: write('checkout.json', BASE()),
      subscenario: write('login.json', sub('login', [step('tap_sign_in')])),
    };
    const { envelope, exitKind } = compare(files[first], files[second]);
    expect(exitKind).toBe('invalid_input');
    expect(exitCodeFor(exitKind)).toBe(3);
    expect(envelope.error.message).toBe(
      `before file ${files[first]} is a ${first} and after file ${files[second]} is a ${second}; compare two files of the same kind`
    );
    expect(envelope.data).toBeUndefined();
  });
});

describe('S20: an invalid or unreadable file is refused, naming which', () => {
  const noId = () => scenario([{ action: 'tap', target: 'Pay', description: 'x' }]);
  const cases = [
    ['fails its schema', () => write('bad.json', noId())],
    ['is not JSON', () => write('bad.json', '{ not json')],
    ['is missing', () => path.join(root, 'missing.json')],
  ];
  describe.each([['before'], ['after']])('the %s file', (side) => {
    test.each(cases)('%s', (_label, make) => {
      const good = write('good.json', BASE());
      const bad = make();
      const { envelope, exitKind } = side === 'before' ? compare(bad, good) : compare(good, bad);
      const alone = handleValidate({ validators, projectRoot: root }, bad);
      expect(exitKind).toBe('invalid_input');
      expect(exitCodeFor(exitKind)).toBe(3);
      expect(envelope.error.kind).toBe('invalid_input');
      expect(envelope.error.message).toBe(`${side} file ${bad}: ${alone.envelope.error.message}`);
      expect(envelope.hint).toBe(alone.envelope.hint);
      expect(envelope.data).toEqual(alone.envelope.data);
    });
  });

  test('a schema failure carries validate\'s data.errors', () => {
    const bad = write('bad.json', noId());
    const { envelope } = compare(write('good.json', BASE()), bad);
    expect(envelope.data.errors.length).toBeGreaterThan(0);
  });
});

describe('decision 1: a duplicate id is refused, naming the file and the id', () => {
  test.each([
    ['before', 'step', (d) => d.steps.push(step('tap_save')), 'tap_save'],
    ['after', 'step', (d) => { d.steps[0].sub_steps = [step('tap_pay')]; }, 'tap_pay'],
    ['before', 'assertion', (d) => d.assertions.push(assertion('assert_total', 'open_cart')), 'assert_total'],
    ['after', 'assertion', (d) => d.assertions.push(assertion('assert_total', 'tap_save')), 'assert_total'],
  ])('a %s file with a duplicate %s id', (side, kind, edit, id) => {
    const before = BASE();
    const after = BASE();
    edit(side === 'before' ? before : after);
    const a = write('before.json', before);
    const b = write('after.json', after);
    const { envelope, exitKind } = compare(a, b);
    expect(exitKind).toBe('invalid_input');
    expect(envelope.error.message).toBe(`${side} file ${side === 'before' ? a : b} uses the ${kind} id "${id}" more than once`);
    expect(envelope.hint).toMatch(/unique/);
  });
});

describe('S29: subscenario calls are compared as written', () => {
  const call = (extra = {}) => ({ id: 'sign_in', action: 'run_scenario', subscenario: 'login', description: 'Sign in', ...extra });
  const LOGIN = sub('login', [step('type_email'), step('type_password')]);
  LOGIN.inputs = { email: { type: 'string' } };

  test('(a) a call whose with changes is edited, naming with; nothing from inside the call', () => {
    write('.glight/subscenarios/login.json', LOGIN);
    const a = write('a.json', scenario([call({ with: { email: 'a@example.com' } })]));
    const b = write('b.json', scenario([call({ with: { email: 'b@example.com' } })]));
    const { envelope } = compare(a, b);
    expect(envelope.data).toEqual({
      kind: 'scenario',
      steps_changed: [{ step_id: 'sign_in', parent_id: null, change: 'edited', fields: ['with'] }],
      checks_changed: [],
      checks_added: [],
    });
  });

  test('(b) two identical scenarios whose called subscenario changed on disk list nothing', () => {
    write('.glight/subscenarios/login.json', LOGIN);
    const a = write('a.json', scenario([call({ with: { email: 'a' } })]));
    const shaBefore = handleValidate({ validators, projectRoot: root }, a).envelope.data.sha256;
    const edited = sub('login', [step('type_email', { target: 'Email address' }), step('tap_go')]);
    edited.inputs = LOGIN.inputs;
    write('.glight/subscenarios/login.json', edited);
    const b = write('b.json', scenario([call({ with: { email: 'a' } })]));
    expect(handleValidate({ validators, projectRoot: root }, b).envelope.data.sha256).not.toBe(shaBefore);
    const { envelope } = compare(a, b);
    expect(envelope.data).toEqual({ kind: 'scenario', steps_changed: [], checks_changed: [], checks_added: [] });
  });

  test('(c) two scenarios with no call, outside any workspace, are compared', async () => {
    fs.rmSync(path.join(root, '.glight'), { recursive: true });
    const after = BASE();
    after.steps.pop();
    after.assertions = [];
    const a = write('a.json', BASE());
    const b = write('b.json', after);
    const { r } = await cli([a, b], { workspace: { kind: 'none', searched: [root] } });
    expect(r.exitKind).toBe('ok');
    expect(r.envelope.data.steps_changed).toEqual([{ step_id: 'tap_pay', parent_id: null, change: 'removed' }]);
  });

  test('(d) a scenario with a call, outside any workspace, is refused as validate refuses it', async () => {
    fs.rmSync(path.join(root, '.glight'), { recursive: true });
    const a = write('a.json', scenario([call({ with: { email: 'a' } })]));
    const b = write('b.json', BASE());
    const { r } = await cli([a, b], { workspace: { kind: 'none', searched: [root] } });
    const alone = handleValidate({ validators, projectRoot: null }, a);
    expect(alone.exitKind).toBe('invalid_input');
    expect(r.exitKind).toBe(alone.exitKind);
    expect(r.envelope.error.message).toBe(`before file ${a}: ${alone.envelope.error.message}`);
  });
});
