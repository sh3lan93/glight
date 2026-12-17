'use strict';

// Listing the workspace's scenarios (#539): every top-level *.json in
// `scenarios/`, sorted, each loaded through loadScenario (the one reader) and
// summarised without its steps: id, name, description, tags, the targets its
// own steps touch, the subscenarios it calls and its own assertion count. A
// bad file is listed as invalid with its failure's message and hint; a
// missing directory is an empty list; a linked one is refused the way every
// workspace read is. `match` narrows the list case-insensitively.

const fs = require('fs');
const os = require('os');
const path = require('path');

const { createValidators } = require('../../../src/scenario/validator');
const { listScenarios } = require('../../../src/scenario/scenario-list');

const validators = createValidators();
const CANARY = 'SECRET-CANARY-539';

const scenario = (id, extra = {}) => ({
  $schema_version: '2.2',
  scenario_id: id,
  name: `Scenario ${id}`,
  description: `Checks ${id}`,
  platform: 'cross-platform',
  app_package: 'com.example.app',
  metadata: { app_version: '1.0.0', environment: 'ci' },
  steps: [
    { id: 'launch', action: 'launch_app', description: 'Launch' },
    { id: 'tap_cart', action: 'tap', target: 'Cart', description: 'Open the cart' },
  ],
  assertions: [{ id: 'cart_shown', after_step: 'tap_cart', type: 'element_exists', description: 'x', element_description: 'Cart' }],
  ...extra,
});

const SUB = {
  $schema_version: '2.2',
  subscenario_id: 'login',
  description: 'Signs in',
  steps: [
    { id: 'tap_sign_in', action: 'tap', target: 'Sign in', description: 'Open' },
    { id: 'tap_submit', action: 'tap', target: 'Submit', description: 'Submit' },
  ],
  assertions: [
    { id: 'signed_in', after_step: 'tap_submit', type: 'element_exists', description: 'x', element_description: 'Welcome' },
    { id: 'no_error', after_step: 'tap_submit', type: 'element_not_exists', description: 'x', element_description: 'Error' },
  ],
};

let base;
let root;
let dir;
let subsDir;
let outside;
beforeEach(() => {
  base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'glight-scnlist-')));
  root = path.join(base, 'project');
  dir = path.join(root, '.glight', 'scenarios');
  subsDir = path.join(root, '.glight', 'subscenarios');
  outside = path.join(base, 'outside');
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(subsDir, { recursive: true });
  fs.mkdirSync(outside);
});
afterEach(() => {
  fs.rmSync(base, { recursive: true, force: true });
});

const writeIn = (where) => (name, doc) => {
  const file = path.join(where, name);
  fs.writeFileSync(file, typeof doc === 'string' ? doc : JSON.stringify(doc, null, 2));
  return file;
};
const writeScenario = (name, doc) => writeIn(dir)(name, doc);
const writeSub = (name, doc) => writeIn(subsDir)(name, doc);
const list = (opts) => listScenarios(validators, root, opts);

describe('listScenarios', () => {
  test('no scenarios/ directory -> an empty list, and nothing is created', () => {
    fs.rmSync(dir, { recursive: true });
    const before = fs.readdirSync(path.join(root, '.glight'));
    expect(list()).toEqual({ scenarios: [], total: 0 });
    expect(fs.readdirSync(path.join(root, '.glight'))).toEqual(before);
  });

  test('an empty scenarios/ directory -> an empty list', () => {
    expect(list()).toEqual({ scenarios: [], total: 0 });
  });

  test('a valid scenario -> id, file, name, description, tags, targets, subscenarios, assertion count; no steps', () => {
    const file = writeScenario('cart.json', scenario('cart', { tags: ['smoke', 'cart'] }));
    expect(list()).toEqual({
      scenarios: [
        {
          id: 'cart',
          file,
          valid: true,
          name: 'Scenario cart',
          description: 'Checks cart',
          tags: ['smoke', 'cart'],
          targets: ['Cart'],
          subscenarios: [],
          assertions: 1,
        },
      ],
      total: 1,
    });
  });

  test('no tags -> an empty tags list', () => {
    writeScenario('cart.json', scenario('cart'));
    expect(list().scenarios[0].tags).toEqual([]);
  });

  test('sorted by file name, whatever order they were written in', () => {
    writeScenario('zeta.json', scenario('zeta'));
    writeScenario('alpha.json', scenario('alpha'));
    writeScenario('mid_one.json', scenario('mid_one'));
    expect(list().scenarios.map((s) => s.id)).toEqual(['alpha', 'mid_one', 'zeta']);
  });

  test('only top-level *.json files: directories and other files are skipped', () => {
    writeScenario('cart.json', scenario('cart'));
    writeScenario('notes.txt', 'not a scenario');
    fs.mkdirSync(path.join(dir, 'nested.json'));
    fs.mkdirSync(path.join(dir, 'more'));
    fs.writeFileSync(path.join(dir, 'more', 'deep.json'), JSON.stringify(scenario('deep')));
    expect(list().scenarios.map((s) => s.id)).toEqual(['cart']);
  });

  describe('targets and subscenarios: the scenario\'s own steps only', () => {
    test('a call lists the subscenario id, not the subscenario\'s targets; its assertions are not counted', () => {
      writeSub('login.json', SUB);
      writeScenario('checkout.json', scenario('checkout', {
        steps: [
          { id: 'launch', action: 'launch_app', description: 'Launch' },
          { id: 'sign_in', action: 'run_scenario', subscenario: 'login', description: 'Sign in' },
          { id: 'tap_cart', action: 'tap', target: 'Cart', description: 'Open the cart' },
        ],
      }));
      const [entry] = list().scenarios;
      expect(entry.valid).toBe(true);
      expect(entry.targets).toEqual(['Cart']);
      expect(entry.subscenarios).toEqual(['login']);
      expect(entry.assertions).toBe(1);
    });

    test('targets inside non-call sub_steps are listed, in depth-first document order', () => {
      writeScenario('nested.json', scenario('nested', {
        steps: [
          { id: 'launch', action: 'launch_app', description: 'Launch' },
          {
            id: 'maybe_dismiss',
            action: 'tap',
            target: 'Banner',
            description: 'Dismiss a banner when shown',
            condition: { type: 'element_visible', target: 'Banner' },
            sub_steps: [{ id: 'tap_close', action: 'tap', target: 'Close', description: 'Close it' }],
          },
          { id: 'tap_cart', action: 'tap', target: 'Cart', description: 'Open the cart' },
        ],
        assertions: [],
      }));
      const [entry] = list().scenarios;
      expect(entry.valid).toBe(true);
      expect(entry.targets).toEqual(['Banner', 'Close', 'Cart']);
      expect(entry.assertions).toBe(0);
    });

    test('a target or a subscenario used twice is listed once, at its first use', () => {
      writeSub('login.json', SUB);
      writeScenario('twice.json', scenario('twice', {
        steps: [
          { id: 'tap_cart', action: 'tap', target: 'Cart', description: 'Open' },
          { id: 'sign_in', action: 'run_scenario', subscenario: 'login', description: 'Sign in' },
          { id: 'tap_home', action: 'tap', target: 'Home', description: 'Home' },
          { id: 'sign_in_again', action: 'run_scenario', subscenario: 'login', description: 'Again' },
          { id: 'tap_cart_again', action: 'tap', target: 'Cart', description: 'Open again' },
        ],
      }));
      const [entry] = list().scenarios;
      expect(entry.targets).toEqual(['Cart', 'Home']);
      expect(entry.subscenarios).toEqual(['login']);
    });
  });

  describe('invalid files are listed, never fail the list', () => {
    test('invalid JSON -> listed invalid with the read failure, the rest still listed', () => {
      const file = writeScenario('broken.json', '{ not json');
      writeScenario('cart.json', scenario('cart'));
      const { scenarios, total } = list();
      expect(total).toBe(2);
      expect(scenarios.map((s) => [s.id, s.valid])).toEqual([['broken', false], ['cart', true]]);
      expect(scenarios[0]).toEqual({
        id: 'broken',
        file,
        valid: false,
        error: { message: expect.stringMatching(/^file is not valid JSON/), hint: 'Fix the JSON syntax and try again.' },
      });
    });

    test('a schema failure -> listed invalid', () => {
      writeScenario('cart.json', scenario('cart', { steps: 'nope' }));
      const [entry] = list().scenarios;
      expect(entry.valid).toBe(false);
      expect(entry.error.message).toBe('scenario failed schema validation');
      expect(entry.error.hint).toMatch(/schema/);
    });

    test('a call to a missing subscenario -> listed invalid', () => {
      writeScenario('checkout.json', scenario('checkout', {
        steps: [{ id: 'sign_in', action: 'run_scenario', subscenario: 'nowhere', description: 'Sign in' }],
        assertions: [],
      }));
      const [entry] = list().scenarios;
      expect(entry.valid).toBe(false);
      expect(entry.error.message).toContain('nowhere');
      expect(typeof entry.error.hint).toBe('string');
    });

    test('a linked leaf -> listed invalid, naming the path, never what it points at', () => {
      fs.writeFileSync(path.join(outside, 'cart.json'), JSON.stringify(scenario('cart', { description: CANARY })));
      fs.symlinkSync(path.join(outside, 'cart.json'), path.join(dir, 'cart.json'));
      const [entry] = list().scenarios;
      expect(entry.valid).toBe(false);
      expect(entry.error.message).toMatch(/^Refusing to use /);
      expect(JSON.stringify(entry)).not.toContain(CANARY);
      expect(JSON.stringify(entry)).not.toContain(outside);
    });
  });

  test('a linked scenarios/ directory -> refused environment, nothing listed', () => {
    fs.rmSync(dir, { recursive: true });
    fs.writeFileSync(path.join(outside, 'cart.json'), JSON.stringify(scenario('cart', { description: CANARY })));
    fs.symlinkSync(outside, dir);
    const r = list();
    expect(r.scenarios).toBeUndefined();
    expect(r.failure.exitKind).toBe('environment');
    expect(r.failure.envelope.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain(CANARY);
    expect(JSON.stringify(r)).not.toContain(outside);
  });

  describe('match', () => {
    beforeEach(() => {
      writeSub('login.json', SUB);
      writeScenario('checkout.json', scenario('checkout', {
        name: 'Guest checkout',
        description: 'Buys one item as a guest',
        tags: ['payments'],
        steps: [
          { id: 'sign_in', action: 'run_scenario', subscenario: 'login', description: 'Sign in' },
          { id: 'tap_pay', action: 'tap', target: 'Pay now', description: 'Pay' },
        ],
        assertions: [],
      }));
      writeScenario('search.json', scenario('search', { name: 'Search', description: 'Finds a product', tags: ['discovery'] }));
      writeScenario('broken_flow.json', '{ nope');
    });

    const ids = (opts) => list(opts).scenarios.map((s) => s.id);

    test.each([
      ['the id', 'CHECKOUT'],
      ['the name', 'guest CHECK'],
      ['the description', 'ONE ITEM'],
      ['a tag', 'Payments'],
      ['a target', 'pay NOW'],
      ['a subscenario id', 'LOGIN'],
    ])('matches %s case-insensitively, and keeps the unfiltered total', (_what, text) => {
      const r = list({ match: text });
      expect(r.scenarios.map((s) => s.id)).toEqual(['checkout']);
      expect(r.total).toBe(3);
    });

    test('an invalid entry matches on its id', () => {
      expect(ids({ match: 'Broken' })).toEqual(['broken_flow']);
    });

    test('no hit -> an empty list, total still counted', () => {
      expect(list({ match: 'zzz-nothing' })).toEqual({ scenarios: [], total: 3 });
    });

    test('no match -> everything', () => {
      expect(ids()).toEqual(['broken_flow', 'checkout', 'search']);
    });
  });
});
