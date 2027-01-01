'use strict';

// What a handler's ctx tells the reach (#619): `finalAttempt` is true only
// on the last attempt of the step's retry policy, so a retried step scrolls
// only once its retries are spent (S8); `reachBlocked` is true under a call
// that is `optional` or `on_failure: skip`, down every nested call, so a
// missed chance the scenario allows is never turned into a scroll (S20).
// Driven through the real runner, with the tap handler wrapped by a probe
// that records the ctx it was given.

const fs = require('fs');
const os = require('os');
const path = require('path');

// `mock`-prefixed, so jest lets the module factory below read them.
const mockSeen = [];
const mockScript = { failUntil: 0 };

jest.mock('../../../src/run/actions', () => {
  const actual = jest.requireActual('../../../src/run/actions');
  const probe = async (step, ctx) => {
    mockSeen.push({ id: step.id, finalAttempt: ctx.finalAttempt, reachBlocked: ctx.reachBlocked === true });
    if (mockSeen.length <= mockScript.failUntil) {
      const err = new Error(`no element matches target "${step.target}"`);
      err.name = 'TargetNotFoundError';
      throw err;
    }
  };
  return {
    ...actual,
    handlerFor: (action) => (action === 'tap' ? probe : actual.handlerFor(action)),
  };
});

const evaluator = require('../../../src/assertion/evaluator');
const catalog = require('../../../src/device/action-catalog');
const { ResultStore } = require('../../../src/result/store');
const { runScenario } = require('../../../src/run/runner');
const { runSettings } = require('../../../src/run/settings');
const { makeFakeBridge, makeFakeClock, el } = require('../../helpers/fake-bridge');

const RUN_ID = 'run_20270101_120000';

let projectRoot;
beforeEach(() => {
  projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-reach-ctx-'));
  mockSeen.length = 0;
  mockScript.failUntil = 0;
});
afterEach(() => {
  fs.rmSync(projectRoot, { recursive: true, force: true });
});

async function exec(steps) {
  const sc = { $schema_version: '2.2', scenario_id: 'demo', app_package: 'com.example.app', steps, assertions: [] };
  const store = new ResultStore({ runId: RUN_ID, scenarioId: sc.scenario_id, projectRoot });
  return runScenario({
    scenario: sc,
    bridge: makeFakeBridge({ elements: [[el('Home')]] }),
    store,
    evaluator,
    catalog,
    projectRoot,
    runId: RUN_ID,
    clock: makeFakeClock(),
    settings: runSettings(null),
    trace: { start: () => {}, step: () => {} },
  });
}

const tap = (id) => ({ id, action: 'tap', description: id, target: 'Home' });

// A call as the loader expands it (src/scenario/expand.js): the inner steps,
// ids prefixed with the call's, as sub_steps, and `expansion` naming it.
const call = (id, subSteps, extra = {}) => ({
  id,
  action: 'run_scenario',
  description: id,
  subscenario: 'sub',
  expansion: { subscenario_id: 'sub', sha256: 'x', inputs: {}, outputs: {}, types: {} },
  sub_steps: subSteps,
  ...extra,
});

describe('finalAttempt', () => {
  test('is false on every attempt but the last of a 3-attempt retry', async () => {
    mockScript.failUntil = 2;
    await exec([{ ...tap('t'), retry_policy: { max_attempts: 3, backoff_ms: 0 } }]);
    expect(mockSeen.map((s) => s.finalAttempt)).toEqual([false, false, true]);
  });

  test('is true on a step with no retry policy: its only attempt is the last', async () => {
    await exec([tap('t')]);
    expect(mockSeen.map((s) => s.finalAttempt)).toEqual([true]);
  });
});

describe('reachBlocked', () => {
  test('is not set at the top level or under a plain call', async () => {
    await exec([tap('top'), call('c', [tap('c.t')])]);
    expect(mockSeen).toEqual([
      expect.objectContaining({ id: 'top', reachBlocked: false }),
      expect.objectContaining({ id: 'c.t', reachBlocked: false }),
    ]);
  });

  test.each([
    ['optional: true', { optional: true }],
    ['on_failure: skip', { on_failure: 'skip' }],
  ])('is set on the inner steps of a call with %s, down a nested call', async (_name, extra) => {
    await exec([
      call('c', [tap('c.t'), call('c.n', [tap('c.n.t')])], extra),
      tap('after'),
    ]);
    expect(mockSeen).toEqual([
      expect.objectContaining({ id: 'c.t', reachBlocked: true }),
      expect.objectContaining({ id: 'c.n.t', reachBlocked: true }),
      expect.objectContaining({ id: 'after', reachBlocked: false }),
    ]);
  });

  test('an optional call nested in a plain one blocks only its own inner steps', async () => {
    await exec([
      call('p', [tap('p.t'), call('p.o', [tap('p.o.t')], { optional: true })]),
    ]);
    expect(mockSeen).toEqual([
      expect.objectContaining({ id: 'p.t', reachBlocked: false }),
      expect.objectContaining({ id: 'p.o.t', reachBlocked: true }),
    ]);
  });
});

// The catalog names the actions the reach covers; the gate and the tests
// read this set, never a list of their own.
describe('reachActions', () => {
  test('is the five actions that act on, or wait for, one element', () => {
    const set = catalog.reachActions();
    expect(set).toBeInstanceOf(Set);
    expect([...set].sort()).toEqual(['capture_value', 'double_tap', 'long_press', 'tap', 'wait_for_element']);
  });

  test('every one of them locates a target and has a glight run handler', () => {
    const { ACTION_HANDLERS } = jest.requireActual('../../../src/run/actions');
    for (const action of catalog.reachActions()) {
      expect(catalog.targetActions()).toContain(action);
      expect(ACTION_HANDLERS).toHaveProperty(action);
    }
  });

  test('a fresh Set each call, so a caller cannot change the catalog', () => {
    catalog.reachActions().add('swipe');
    expect(catalog.reachActions().has('swipe')).toBe(false);
  });
});
