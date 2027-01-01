'use strict';

// #618 S33: each scenario of a `glight suite` reads its own start crash list
// and records its own failure evidence, so a crash in one scenario is never
// reported on the next. Driven through handleSuite with the real
// replayAndFinalize on one fake bridge, as the suite verb holds one open.

const fs = require('fs');
const os = require('os');
const path = require('path');

const { handleSuite } = require('../../../../src/run/suite/handle');
const { ResultStore } = require('../../../../src/result/store');
const { finalizeRun } = require('../../../../src/cli');
const { makeFakeBridge, makeFakeClock, el } = require('../../../helpers/fake-bridge');

let root;
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'glight-suite-evidence-')));
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const NOW = new Date(Date.UTC(2027, 0, 1, 10, 0, 0));
const crash = (id) => ({ id, process: 'com.example.app', timestamp: '2027-01-01T10:00:00Z' });

function scenario(id, target) {
  return {
    $schema_version: '2.1', scenario_id: id, app_package: 'com.example.app',
    steps: [{ id: `tap_${id}`, action: 'tap', description: 'd', target }], assertions: [],
  };
}

test('S33: the first scenario\'s crash is found, the second reads none', async () => {
  const selected = [scenario('first', 'Crashes'), scenario('second', 'Missing')].map((sc) => {
    const file = path.join(root, `${sc.scenario_id}.json`);
    fs.writeFileSync(file, JSON.stringify(sc));
    return { scenario: sc, file, sha256: 'a'.repeat(64) };
  });
  // Start and end of the first scenario, then start and end of the second.
  const lists = [[], [crash('r1')], [crash('r1')], [crash('r1')]];
  const bridge = makeFakeBridge({ elements: [[el('Home')]], methods: { listCrashes: (_a, n) => lists[n - 1] } });

  const r = await handleSuite(
    {
      bridge, projectRoot: root, now: () => NOW, resultStoreFactory: (args) => new ResultStore(args),
      memoryStoreFactory: null, finalizeRun, clock: makeFakeClock(), loadConfig: () => null, env: {},
    },
    { selected, deviceId: null, device: { platform: 'android' } }
  );
  expect(r.exitKind).toBe('test_failed');

  const results = r.envelope.data.scenarios.map((s) => JSON.parse(fs.readFileSync(path.join(root, s.result_path), 'utf8')));
  expect(results.map((x) => x.scenario_id)).toEqual(['first', 'second']);
  expect(results[0].failure_evidence).toMatchObject({ crash: 'found', failures: [expect.objectContaining({ step_id: 'tap_first' })] });
  expect(results[0].crashes.map((c) => c.crash_id)).toEqual(['r1']);
  expect(results[1].failure_evidence).toMatchObject({ crash: 'none', failures: [expect.objectContaining({ step_id: 'tap_second' })] });
  expect(results[1].crashes || []).toEqual([]);

  // Each scenario read its own start list before its own first step.
  const names = bridge.methods();
  const taps = names.map((m, i) => [m, i]).filter(([m]) => m === 'listElements').map(([, i]) => i);
  const reads = names.map((m, i) => [m, i]).filter(([m]) => m === 'listCrashes').map(([, i]) => i);
  expect(reads).toHaveLength(4);
  expect(reads[0]).toBeLessThan(taps[0]);
  expect(reads[2]).toBeGreaterThan(reads[1]);
  expect(reads[2]).toBeLessThan(taps[taps.length - 1]);
});
