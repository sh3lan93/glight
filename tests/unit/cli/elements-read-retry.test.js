'use strict';

// #637: one element read retried after "uiautomator dump: exit status 255",
// driven through the verb's own connectBridge seam with a real DeviceBridge.

const fs = require('fs');
const os = require('os');
const path = require('path');

const { buildProgram } = require('../../../src/cli');
const { DeviceBridge } = require('../../../src/device/bridge');
const { exitCodeFor } = require('../../../src/output/envelope');
const { makeEvent, telemetryPayload } = require('../../../src/observe/event');

const READ_TOOL = 'mobile_list_elements_on_screen';
const DUMP_BREAK =
  'failed to dump UI from device test: failed to get view tree dump: failed to run uiautomator dump: exit status 255';
const ELEMENTS = [{ type: 'android.widget.Button', label: 'OK', coordinates: { x: 0, y: 0, width: 10, height: 10 } }];

function makeWorkspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-read-retry-'));
  fs.mkdirSync(path.join(root, '.glight'), { recursive: true });
  fs.writeFileSync(path.join(root, '.glight', 'config.json'), '{}');
  return root;
}

function retryEvents(root) {
  const logFile = path.join(root, '.glight', '.logs', 'glight.ndjson');
  if (!fs.existsSync(logFile)) return [];
  return fs
    .readFileSync(logFile, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .filter((e) => e.event === 'device.read_retried');
}

// A real bridge whose first `failures` json reads fail with the dump break.
function makeBridge({ failures, engine = 'mobilecli' }) {
  const reads = [];
  const call = async (tool, args) => {
    if (tool !== READ_TOOL || args.format !== 'json') return {};
    reads.push(args);
    if (reads.length <= failures) throw new Error(DUMP_BREAK);
    return ELEMENTS;
  };
  return { bridge: new DeviceBridge({ call, engine, sleep: async () => {} }), reads };
}

async function runElements(bridge) {
  const root = makeWorkspace();
  const emitted = [];
  const stdout = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
  try {
    await buildProgram({
      projectRoot: root,
      cwd: root,
      platform: 'darwin',
      deviceBridgeFactory: async () => ({ bridge, close: async () => {} }),
      emit: (r) => emitted.push(r),
    }).parseAsync(['node', 'glight', 'elements']);
    expect(stdout).not.toHaveBeenCalled();
  } finally {
    stdout.mockRestore();
  }
  expect(emitted).toHaveLength(1);
  return { ...emitted[0], root };
}

describe('glight elements with a retried screen read (#637)', () => {
  it('succeeds when the second read does (S13)', async () => {
    const { bridge, reads } = makeBridge({ failures: 1 });
    const r = await runElements(bridge);
    expect(r.envelope.ok).toBe(true);
    expect(r.envelope.data).toHaveLength(1);
    expect(exitCodeFor(r.exitKind)).toBe(0);
    expect(reads).toHaveLength(2);
    const untouched = await runElements(makeBridge({ failures: 0 }).bridge);
    expect(r.envelope).toEqual(untouched.envelope);
  });

  it.each([
    ['recovered', 1, true],
    ['failed again', Infinity, false],
  ])('records one device.read_retried event when the read %s (S16)', async (_label, failures, recovered) => {
    const { root } = await runElements(makeBridge({ failures }).bridge);
    const events = retryEvents(root);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ level: 'info', src: 'cli', verb: 'elements', tool: READ_TOOL, recovered });
  });

  it('records nothing when no read is retried', async () => {
    const { root } = await runElements(makeBridge({ failures: 0 }).bridge);
    expect(retryEvents(root)).toEqual([]);
  });

  it('stops listening when the verb ends', async () => {
    const { bridge } = makeBridge({ failures: 0 });
    const off = jest.fn();
    bridge.onReadRetried = jest.fn(() => off);
    await runElements(bridge);
    expect(bridge.onReadRetried).toHaveBeenCalledTimes(1);
    expect(off).toHaveBeenCalledTimes(1);
  });

  it('serves a bridge without onReadRetried', async () => {
    const r = await runElements({ listElements: async () => [] });
    expect(r.envelope.ok).toBe(true);
  });

  // S4: a device that is really gone.
  it('fails exactly as a bridge that does not retry', async () => {
    const retried = makeBridge({ failures: Infinity });
    const single = makeBridge({ failures: Infinity, engine: 'legacy' });
    const a = await runElements(retried.bridge);
    const b = await runElements(single.bridge);
    expect(retried.reads).toHaveLength(2);
    expect(single.reads).toHaveLength(1);
    expect(a.envelope.error).toEqual({ kind: 'device', message: DUMP_BREAK });
    expect(a.envelope).toEqual(b.envelope);
    expect(exitCodeFor(a.exitKind)).toBe(exitCodeFor(b.exitKind));
  });

  it('sends the event by name but keeps `recovered` on this machine', () => {
    const payload = telemetryPayload(
      makeEvent({ level: 'info', src: 'cli', event: 'device.read_retried', verb: 'elements', tool: READ_TOOL, recovered: true })
    );
    expect(payload).toMatchObject({ event: 'device.read_retried', verb: 'elements', tool: READ_TOOL });
    expect(payload).not.toHaveProperty('recovered');
  });
});
