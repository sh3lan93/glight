'use strict';

// The failure evidence module (#618): what glight reads after a failure, how
// it classifies the target, and how it compares the crash lists. The target
// state is tested with the REAL evaluator injected, the one the resolver and
// `element_visible` use, so there is no second intersect rule to agree with.

const fs = require('fs');
const path = require('path');

const evaluator = require('../../../src/assertion/evaluator');
const failureProbe = require('../../../src/device/failure-probe');
const { CRASH_PROBE_TIMEOUT_MS } = failureProbe;
const { timeoutError } = require('../../../src/device/device-call');
const {
  CrashListUnverifiableError,
  CrashListUnavailableError,
} = require('../../../src/device/crash-model');
const { makeFakeBridge, el } = require('../../helpers/fake-bridge');
const {
  watchReads,
  noteStepEvidence,
  stepEvidenceOf,
  targetState,
  MAX_EVIDENCE_ELEMENTS,
  evidenceElements,
  failureEntry,
  evidenceLimitMs,
  boundedRead,
  isAppReport,
  crashVerdict,
  readAfterStop,
  readCrashBaseline,
} = require('../../../src/run/evidence');

const APP = 'com.example.app';
const SCREEN = { width: 1080, height: 2400 };
const IPS = fs.readFileSync(path.join(__dirname, '..', '..', 'fixtures', 'device', 'ios-crash-report.ips'), 'utf8');

// The hand-written report with its header's bundle id replaced.
const ipsFor = (bundleId) => IPS.replace('"bundleID":"com.example.app"', `"bundleID":"${bundleId}"`);

const report = (id, process, timestamp = '2027-01-01T10:00:00Z') => ({ id, process, timestamp });

// A readText over a table of texts, logging each id it was asked for.
function texts(table) {
  const asked = [];
  const readText = async (id) => {
    asked.push(id);
    const v = table[id];
    if (v && v.timedOut) return { timedOut: true };
    if (v && v.unread) return { unread: true, error: new Error('unreadable') };
    return { value: v };
  };
  return { readText, asked };
}

const never = () => new Promise(() => {});

describe('failure-probe exports', () => {
  test('withDeadline and TIMED_OUT are the probe\'s own', async () => {
    expect(typeof failureProbe.withDeadline).toBe('function');
    expect(typeof failureProbe.TIMED_OUT).toBe('symbol');
    await expect(failureProbe.withDeadline(never(), 1)).resolves.toBe(failureProbe.TIMED_OUT);
    await expect(failureProbe.withDeadline(Promise.resolve(7), 1000)).resolves.toBe(7);
  });
});

describe('watchReads', () => {
  test('keeps the last successful element list and screen size, and makes no call of its own', async () => {
    const lists = [[el('A')], [el('B')]];
    const fake = makeFakeBridge({ elements: lists, screenSize: SCREEN });
    const w = watchReads(fake);
    expect(w.last()).toEqual({ elements: null, screenSize: null });
    expect(fake.calls).toHaveLength(0);

    await w.bridge.listElements();
    await w.bridge.getScreenSize();
    await w.bridge.listElements();
    expect(w.last()).toEqual({ elements: [el('B')], screenSize: SCREEN });
    expect(fake.methods()).toEqual(['listElements', 'getScreenSize', 'listElements']);
  });

  test('a failed read keeps the previous answer', async () => {
    const fake = makeFakeBridge({
      methods: { listElements: (_a, n) => { if (n === 2) throw new Error('gone'); return [el('A')]; } },
    });
    const w = watchReads(fake);
    await w.bridge.listElements();
    await expect(w.bridge.listElements()).rejects.toThrow('gone');
    expect(w.last().elements).toEqual([el('A')]);
  });

  test('forwards every other property unchanged, bound to a class instance', async () => {
    class Bridge {
      constructor() { this.secret = 41; }
      async tap(x) { return this.secret + x; }
      async listElements() { return [el(String(this.secret))]; }
    }
    const w = watchReads(new Bridge());
    await expect(w.bridge.tap(1)).resolves.toBe(42);
    expect(w.bridge.secret).toBe(41);
    await w.bridge.listElements();
    expect(w.last().elements).toEqual([el('41')]);
    w.reset();
    expect(w.last()).toEqual({ elements: null, screenSize: null });
  });

  test('a fake bridge keeps its call log through the proxy', async () => {
    const fake = makeFakeBridge();
    const w = watchReads(fake);
    await w.bridge.tap(1, 2);
    expect(w.bridge.calls).toBe(fake.calls);
    expect(w.bridge.of('tap')).toHaveLength(1);
  });
});

describe('noteStepEvidence / stepEvidenceOf', () => {
  test('the first note wins', () => {
    const err = new Error('x');
    noteStepEvidence(err, { elements: [el('inner')], screenSize: SCREEN, step_id: 'c.tap', target: 'Cart' });
    noteStepEvidence(err, { elements: [el('outer')], screenSize: SCREEN, step_id: 'c' });
    expect(stepEvidenceOf(err)).toEqual({
      elements: [el('inner')], screenSize: SCREEN, step_id: 'c.tap', target: 'Cart', pattern: null,
    });
  });

  test('an error with no note, and a non-object error, have none', () => {
    expect(stepEvidenceOf(new Error('y'))).toBeNull();
    expect(() => noteStepEvidence('boom', { elements: [] })).not.toThrow();
    expect(stepEvidenceOf('boom')).toBeNull();
    expect(stepEvidenceOf(null)).toBeNull();
  });
});

describe('targetState', () => {
  test('S4: a listed target on screen is on_screen', () => {
    expect(targetState([el('Pay', { bounds: [0, 100, 200, 200] })], SCREEN, { target: 'Pay' }, evaluator)).toBe('on_screen');
  });

  test('S5: a target listed only below the screen is off_screen', () => {
    const list = [el('Checkout', { bounds: [0, 2500, 200, 2600] })];
    expect(targetState(list, SCREEN, { target: 'Checkout' }, evaluator)).toBe('off_screen');
  });

  test('S6: bounds crossing the edge are on_screen; ending exactly at the edge is off_screen', () => {
    expect(targetState([el('Cross', { bounds: [0, 2300, 200, 2500] })], SCREEN, { target: 'Cross' }, evaluator)).toBe('on_screen');
    expect(targetState([el('Touch', { bounds: [0, 2400, 200, 2500] })], SCREEN, { target: 'Touch' }, evaluator)).toBe('off_screen');
  });

  test('S6: it uses the evaluator it is given, with no rule of its own', () => {
    const calls = [];
    const fakeEval = { onScreenMatches: (...a) => { calls.push(a); return { shown: [], offScreen: [{}] }; } };
    expect(targetState([el('X')], SCREEN, { target: 'X' }, fakeEval)).toBe('off_screen');
    expect(calls).toEqual([[[el('X')], SCREEN, { target: 'X', pattern: undefined }]]);
  });

  test('S7: no match is not_listed', () => {
    expect(targetState([el('Other')], SCREEN, { target: 'Pay' }, evaluator)).toBe('not_listed');
    expect(targetState([], SCREEN, { target: 'Pay' }, evaluator)).toBe('not_listed');
  });

  test('S8: no target and no pattern is null, not not_listed', () => {
    expect(targetState([el('A')], SCREEN, {}, evaluator)).toBeNull();
    expect(targetState([el('A')], SCREEN, { target: '   ', pattern: '' }, evaluator)).toBeNull();
  });

  test('S9: a target_pattern alone, matched off screen, is off_screen', () => {
    const list = [el('Order #12', { bounds: [1100, 0, 1300, 100] }), el('Order #x', { bounds: [0, 0, 10, 10] })];
    expect(targetState(list, SCREEN, { pattern: '^Order #\\d+$' }, evaluator)).toBe('off_screen');
  });

  test('unread elements, a missing screen size, or a broken pattern give null', () => {
    expect(targetState(null, SCREEN, { target: 'Pay' }, evaluator)).toBeNull();
    expect(targetState([el('Pay')], null, { target: 'Pay' }, evaluator)).toBeNull();
    expect(targetState([el('Pay')], SCREEN, { pattern: '(' }, evaluator)).toBeNull();
  });
});

describe('evidenceElements', () => {
  const many = (n) => Array.from({ length: n }, (_, i) => el(`e${i}`, { center: [1, 1], extra: 'x' }));

  test('S16: 301 elements keep 300 and are truncated', () => {
    const r = evidenceElements(many(301));
    expect(MAX_EVIDENCE_ELEMENTS).toBe(300);
    expect(r.elements).toHaveLength(300);
    expect(r.elements_truncated).toBe(true);
    expect(r.elements[299].text).toBe('e299');
  });

  test('S16: exactly 300 keep 300, not truncated', () => {
    const r = evidenceElements(many(300));
    expect(r.elements).toHaveLength(300);
    expect(r.elements_truncated).toBe(false);
  });

  test('S16: each element keeps only text, label, type and bounds', () => {
    const r = evidenceElements([
      { text: 'Pay', accessibility_label: 'Pay button', type: 'Button', bounds: [1, 2, 3, 4], center: [2, 3], id: 'x' },
      { center: [0, 0] },
    ]);
    expect(r.elements).toEqual([
      { text: 'Pay', label: 'Pay button', type: 'Button', bounds: [1, 2, 3, 4] },
      { text: null, label: null, type: null, bounds: null },
    ]);
  });

  test('an unread list stays null', () => {
    expect(evidenceElements(null)).toEqual({ elements: null, elements_truncated: false });
  });
});

describe('failureEntry', () => {
  test('S5: builds the stored entry, keeping the off-screen element with its bounds', () => {
    const list = [el('Checkout', { bounds: [0, 2500, 200, 2600] })];
    const entry = failureEntry({ step_id: 'tap_checkout', by: 'glight', target: 'Checkout', elements: list, screenSize: SCREEN }, evaluator);
    expect(entry).toEqual({
      step_id: 'tap_checkout',
      assertion_id: null,
      by: 'glight',
      timed_out: false,
      target_state: 'off_screen',
      elements: [{ text: 'Checkout', label: null, type: null, bounds: [0, 2500, 200, 2600] }],
      elements_truncated: false,
    });
  });

  test('S8: an assertion entry with no target has target_state null', () => {
    const entry = failureEntry({ step_id: 's', assertion_id: 'a', by: 'agent', timed_out: true, elements: null, screenSize: null }, evaluator);
    expect(entry).toMatchObject({ assertion_id: 'a', by: 'agent', timed_out: true, target_state: null, elements: null });
  });
});

describe('evidenceLimitMs', () => {
  test('is the crash probe limit, stretched by GLIGHT_TIMEOUT_SCALE', () => {
    expect(evidenceLimitMs({})).toBe(CRASH_PROBE_TIMEOUT_MS);
    expect(evidenceLimitMs({ GLIGHT_TIMEOUT_SCALE: '2.5' })).toBe(Math.round(CRASH_PROBE_TIMEOUT_MS * 2.5));
    expect(evidenceLimitMs({ GLIGHT_TIMEOUT_SCALE: 'nope' })).toBe(CRASH_PROBE_TIMEOUT_MS);
  });
});

describe('boundedRead', () => {
  test('a value, a rejection, a synchronous throw', async () => {
    await expect(boundedRead(async () => 5, 100)).resolves.toEqual({ value: 5 });
    const err = new Error('no');
    await expect(boundedRead(async () => { throw err; }, 100)).resolves.toEqual({ unread: true, error: err });
    await expect(boundedRead(() => { throw err; }, 100)).resolves.toEqual({ unread: true, error: err });
  });

  test('an engine timeout counts as timed out', async () => {
    await expect(boundedRead(async () => { throw timeoutError('slow'); }, 100)).resolves.toEqual({ timedOut: true });
  });

  describe('with fake timers', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    test('a hanging read times out at the limit, not before', async () => {
      let settled = null;
      boundedRead(never, 3000).then((r) => { settled = r; });
      await jest.advanceTimersByTimeAsync(2999);
      expect(settled).toBeNull();
      await jest.advanceTimersByTimeAsync(1);
      expect(settled).toEqual({ timedOut: true });
    });

    test('the scaled limit waits longer', async () => {
      let settled = null;
      boundedRead(never, evidenceLimitMs({ GLIGHT_TIMEOUT_SCALE: '2' })).then((r) => { settled = r; });
      await jest.advanceTimersByTimeAsync(CRASH_PROBE_TIMEOUT_MS);
      expect(settled).toBeNull();
      await jest.advanceTimersByTimeAsync(CRASH_PROBE_TIMEOUT_MS);
      expect(settled).toEqual({ timedOut: true });
    });
  });
});

describe('isAppReport', () => {
  test('a process equal to the app ID matches with no text read', async () => {
    const { readText, asked } = texts({});
    await expect(isAppReport(report('r2', APP), { appId: APP, platform: 'ios', readText })).resolves.toEqual({ match: true, timedOut: false });
    expect(asked).toEqual([]);
  });

  test('S34: on iOS a Runner report matches by its own header\'s bundleID', async () => {
    const { readText, asked } = texts({ r2: IPS });
    await expect(isAppReport(report('r2', 'Runner'), { appId: APP, platform: 'ios', readText })).resolves.toEqual({ match: true, timedOut: false });
    expect(asked).toEqual(['r2']);
  });

  test.each([
    ['S35.1 another Flutter app', ipsFor('com.other.flutterapp')],
    ['S35.2 the app\'s own extension', ipsFor('com.example.app.widget')],
    ['S35.4 no JSON first line', 'Incident Identifier: 123\n{"bundleID":"com.example.app"}'],
    ['S35.4 a header without bundleID', '{"app_name":"Runner"}\n{}'],
    ['S35.4 a bundleID that is not a string', '{"bundleID":7}\n{}'],
    ['S35.4 a text that is not a string', { bundleID: APP }],
    ['S35.4 an empty text', ''],
  ])('%s: no match', async (_name, text) => {
    const { readText } = texts({ r2: text });
    await expect(isAppReport(report('r2', 'Runner'), { appId: APP, platform: 'ios', readText })).resolves.toEqual({ match: false, timedOut: false });
  });

  test('S35.3: a text that cannot be read is no match; one that timed out says so', async () => {
    await expect(isAppReport(report('r2', 'Runner'), { appId: APP, platform: 'ios', readText: texts({ r2: { unread: true } }).readText }))
      .resolves.toEqual({ match: false, timedOut: false });
    await expect(isAppReport(report('r2', 'Runner'), { appId: APP, platform: 'ios', readText: texts({ r2: { timedOut: true } }).readText }))
      .resolves.toEqual({ match: false, timedOut: true });
  });

  test('S35.5: a report with no id, or one crashIdRefusal refuses, is never read', async () => {
    const { readText, asked } = texts({});
    for (const id of [null, '../etc', '-flag', 'a/b']) {
      await expect(isAppReport(report(id, 'Runner'), { appId: APP, platform: 'ios', readText })).resolves.toEqual({ match: false, timedOut: false });
    }
    expect(asked).toEqual([]);
  });

  test('S35.7: never reads a text on Android, or on an unknown platform', async () => {
    const { readText, asked } = texts({ r2: IPS });
    for (const platform of ['android', undefined, null, 'IOS']) {
      await expect(isAppReport(report('r2', 'Runner'), { appId: APP, platform, readText })).resolves.toEqual({ match: false, timedOut: false });
    }
    expect(asked).toEqual([]);
  });

  test('no readText: no match', async () => {
    await expect(isAppReport(report('r2', 'Runner'), { appId: APP, platform: 'ios' })).resolves.toEqual({ match: false, timedOut: false });
  });
});

describe('crashVerdict', () => {
  const r1 = report('r1', 'com.android.systemui');
  const verdict = (o) => crashVerdict({ appId: APP, platform: 'android', ...o });

  test('S17: a new report naming the app is found, the old one is not matched', async () => {
    const r2 = report('r2', APP);
    await expect(verdict({ start: [r1], end: [r1, r2] })).resolves.toEqual({ crash: 'found', matched: [r2], timedOut: false });
  });

  test('S18: the same report in both lists is none', async () => {
    await expect(verdict({ start: [r1], end: [r1] })).resolves.toEqual({ crash: 'none', matched: [], timedOut: false });
    await expect(verdict({ start: [], end: [] })).resolves.toMatchObject({ crash: 'none' });
  });

  test('S19.1: a new report of a system class is unknown', async () => {
    await expect(verdict({ start: [], end: [report('r9', 'system_server')] })).resolves.toEqual({ crash: 'unknown', matched: [], timedOut: false });
  });

  test('S19.2 / S19.3: an unread list on either side is unknown, never none, and reads no text', async () => {
    const { readText, asked } = texts({ r2: IPS });
    const r2 = report('r2', APP);
    for (const [start, end] of [[null, [r1]], [[r1], null], [null, null], [null, [r1, r2]]]) {
      await expect(crashVerdict({ start, end, appId: APP, platform: 'ios', readText })).resolves.toEqual({ crash: 'unknown', matched: [], timedOut: false });
    }
    expect(asked).toEqual([]);
  });

  test('S19.5: a report with a time that has no time zone still reads found', async () => {
    const r2 = report('r2', APP, '2027-01-01 10:00:00');
    await expect(verdict({ start: [r1], end: [r1, r2] })).resolves.toMatchObject({ crash: 'found', matched: [r2] });
  });

  test('S32a: reports are compared by id, not position or time', async () => {
    const a = report('r1', APP, '2027-01-01T10:00:00Z');
    const b = report('r1', APP, 'Jan 1 2027');
    await expect(verdict({ start: [report('r0', 'x'), a], end: [b, report('r0', 'x')] })).resolves.toMatchObject({ crash: 'none' });
  });

  test('S32b: a report with no id counts as new and is matched', async () => {
    const noId = report(null, APP);
    await expect(verdict({ start: [report(null, APP)], end: [noId] })).resolves.toEqual({ crash: 'found', matched: [noId], timedOut: false });
  });

  describe('on iOS', () => {
    const ios = (o) => crashVerdict({ appId: APP, platform: 'ios', start: [r1], ...o });

    test('S34.1: a Runner report whose header names the app is found after one read', async () => {
      const { readText, asked } = texts({ r2: IPS });
      const r2 = report('r2', 'Runner');
      await expect(ios({ end: [r1, r2], readText })).resolves.toEqual({ crash: 'found', matched: [r2], timedOut: false });
      expect(asked).toEqual(['r2']);
    });

    test('S34: a report whose process is the app ID reads found with no text read', async () => {
      const { readText, asked } = texts({});
      const r2 = report('r2', APP);
      await expect(ios({ end: [r2], readText })).resolves.toMatchObject({ crash: 'found', matched: [r2] });
      expect(asked).toEqual([]);
    });

    test('S34: the app\'s report and a system-class report: found, only the app\'s matched', async () => {
      const { readText, asked } = texts({ r2: IPS, r3: ipsFor('com.apple.springboard') });
      const sys = report('r3', 'SpringBoard');
      const r2 = report('r2', 'Runner');
      await expect(ios({ end: [sys, r2], readText })).resolves.toEqual({ crash: 'found', matched: [r2], timedOut: false });
      expect(asked).toEqual(['r3', 'r2']);
    });

    test('S34: reading stops at the first report whose text matches', async () => {
      const { readText, asked } = texts({ r2: IPS, r3: IPS });
      const r2 = report('r2', 'Runner');
      const r3 = report('r3', 'Runner');
      await expect(ios({ end: [r2, r3], readText })).resolves.toEqual({ crash: 'found', matched: [r2], timedOut: false });
      expect(asked).toEqual(['r2']);
    });

    test('S35.1: a Runner report of another app is unknown', async () => {
      const { readText } = texts({ r2: ipsFor('com.other.flutterapp') });
      await expect(ios({ end: [report('r2', 'Runner')], readText })).resolves.toEqual({ crash: 'unknown', matched: [], timedOut: false });
    });

    test('S35.2: the app\'s own extension is unknown', async () => {
      const { readText } = texts({ r2: ipsFor('com.example.app.widget') });
      await expect(ios({ end: [report('r2', 'Runner')], readText })).resolves.toMatchObject({ crash: 'unknown', matched: [] });
    });

    test('S35.3: an unreadable text is unknown', async () => {
      const { readText } = texts({ r2: { unread: true } });
      await expect(ios({ end: [report('r2', 'Runner')], readText })).resolves.toMatchObject({ crash: 'unknown', matched: [] });
    });

    test('S35.4: a text with no usable header is unknown', async () => {
      const { readText } = texts({ r2: 'not json\n{}' });
      await expect(ios({ end: [report('r2', 'Runner')], readText })).resolves.toMatchObject({ crash: 'unknown', matched: [] });
    });

    test('S35.5: a Runner report with no id is unknown and never read', async () => {
      const { readText, asked } = texts({});
      await expect(ios({ end: [report(null, 'Runner')], readText })).resolves.toMatchObject({ crash: 'unknown', matched: [] });
      expect(asked).toEqual([]);
    });

    test('S35.6: two new Runner reports, another app\'s then this one\'s: found, only the second', async () => {
      const { readText, asked } = texts({ a: ipsFor('com.other.flutterapp'), b: IPS });
      const a = report('a', 'Runner');
      const b = report('b', 'Runner');
      await expect(ios({ end: [a, b], readText })).resolves.toEqual({ crash: 'found', matched: [b], timedOut: false });
      expect(asked).toEqual(['a', 'b']);
    });

    test('S35.8: a timeout on the first text read stops every later read', async () => {
      const { readText, asked } = texts({ a: { timedOut: true }, b: IPS });
      await expect(ios({ end: [report('a', 'Runner'), report('b', 'Runner')], readText }))
        .resolves.toEqual({ crash: 'unknown', matched: [], timedOut: true });
      expect(asked).toEqual(['a']);
    });
  });

  test('S35.7: on Android a new report not named by the package is unknown and no text is read', async () => {
    const { readText, asked } = texts({ r2: IPS });
    await expect(verdict({ start: [], end: [report('r2', 'Runner')], readText })).resolves.toMatchObject({ crash: 'unknown', matched: [] });
    expect(asked).toEqual([]);
  });
});

describe('readAfterStop', () => {
  const start = [report('r1', 'system_server')];

  test('reads, in order, the screen size, the app in front, the elements and the crash list', async () => {
    const fake = makeFakeBridge({
      elements: [[el('Pay')]],
      screenSize: SCREEN,
      methods: { listCrashes: () => start },
    });
    const r = await readAfterStop({ bridge: fake, platform: 'android', appId: APP, start, needElements: true, limitMs: 100 });
    expect(r).toEqual({ screen: SCREEN, app_in_front: APP, elements: [el('Pay')], crash: 'none', matched: [], timedOut: false });
    expect(fake.methods()).toEqual(['getScreenSize', 'getForegroundApp', 'listElements', 'listCrashes']);
  });

  test('skips the elements when the step already read them', async () => {
    const fake = makeFakeBridge({ methods: { listCrashes: () => start } });
    const r = await readAfterStop({ bridge: fake, platform: 'android', appId: APP, start, needElements: false, limitMs: 100 });
    expect(r.elements).toBeNull();
    expect(fake.of('listElements')).toHaveLength(0);
  });

  test('S17: a new crash of the app is found and matched', async () => {
    const r2 = report('r2', APP);
    const fake = makeFakeBridge({ methods: { listCrashes: () => [...start, r2] } });
    const r = await readAfterStop({ bridge: fake, platform: 'android', appId: APP, start, needElements: false, limitMs: 100 });
    expect(r).toMatchObject({ crash: 'found', matched: [r2] });
  });

  test('S34: on iOS a Runner report is read once through getCrash and found', async () => {
    const r2 = report('r2', 'Runner');
    const fake = makeFakeBridge({ platform: 'ios', methods: { listCrashes: () => [...start, r2], getCrash: () => IPS } });
    const r = await readAfterStop({ bridge: fake, platform: 'ios', appId: APP, start, needElements: false, limitMs: 100 });
    expect(r).toMatchObject({ crash: 'found', matched: [r2] });
    expect(fake.of('getCrash').map((c) => c.args)).toEqual([['r2']]);
    expect(JSON.stringify(r)).not.toContain('bundleID');
  });

  test('S35.7: on Android getCrash is never called', async () => {
    const fake = makeFakeBridge({ methods: { listCrashes: () => [...start, report('r2', 'Runner')], getCrash: () => IPS } });
    const r = await readAfterStop({ bridge: fake, platform: 'android', appId: APP, start, needElements: false, limitMs: 100 });
    expect(r.crash).toBe('unknown');
    expect(fake.of('getCrash')).toHaveLength(0);
  });

  test('S35.3: getCrash throwing CrashListUnavailableError is unknown', async () => {
    const fake = makeFakeBridge({
      methods: { listCrashes: () => [report('r2', 'Runner')], getCrash: () => { throw new CrashListUnavailableError('x'); } },
    });
    const r = await readAfterStop({ bridge: fake, platform: 'ios', appId: APP, start: [], needElements: false, limitMs: 100 });
    expect(r).toMatchObject({ crash: 'unknown', matched: [], timedOut: false });
  });

  test('S35.3: a getCrash that hangs past its limit is unknown', async () => {
    const fake = makeFakeBridge({ methods: { listCrashes: () => [report('r2', 'Runner')], getCrash: never } });
    const r = await readAfterStop({ bridge: fake, platform: 'ios', appId: APP, start: [], needElements: false, limitMs: 5 });
    expect(r).toMatchObject({ crash: 'unknown', matched: [], timedOut: true });
  });

  test.each([
    ['CrashListUnverifiableError', () => { throw new CrashListUnverifiableError(); }],
    ['CrashListUnavailableError', () => { throw new CrashListUnavailableError('emulator-5554'); }],
    ['a plain error', () => { throw new Error('engine'); }],
  ])('S19.4: listCrashes throwing %s is unknown', async (_n, listCrashes) => {
    const fake = makeFakeBridge({ methods: { listCrashes } });
    const r = await readAfterStop({ bridge: fake, platform: 'ios', appId: APP, start, needElements: false, limitMs: 100 });
    expect(r).toMatchObject({ crash: 'unknown', matched: [], timedOut: false, app_in_front: APP });
  });

  test('S19.2: an unread start list is unknown, whatever the end list says', async () => {
    const fake = makeFakeBridge({ methods: { listCrashes: () => [report('r2', APP)] } });
    const r = await readAfterStop({ bridge: fake, platform: 'android', appId: APP, start: null, needElements: false, limitMs: 100 });
    expect(r).toMatchObject({ crash: 'unknown', matched: [] });
  });

  test('a bridge without a method reads it as unread', async () => {
    const bridge = { getScreenSize: async () => SCREEN };
    const r = await readAfterStop({ bridge, platform: 'android', appId: APP, start, needElements: true, limitMs: 100 });
    expect(r).toEqual({ screen: SCREEN, app_in_front: null, elements: null, crash: 'unknown', matched: [], timedOut: false });
  });

  test('reads that throw leave null facts and never throw', async () => {
    const boom = () => { throw new Error('gone'); };
    const fake = makeFakeBridge({ methods: { getScreenSize: boom, getForegroundApp: boom, listElements: boom, listCrashes: boom } });
    const r = await readAfterStop({ bridge: fake, platform: 'android', appId: APP, start, needElements: true, limitMs: 100 });
    expect(r).toEqual({ screen: null, app_in_front: null, elements: null, crash: 'unknown', matched: [], timedOut: false });
    expect(fake.methods()).toEqual(['getScreenSize', 'getForegroundApp', 'listElements', 'listCrashes']);
  });

  test('nothing is read after the first timeout', async () => {
    const fake = makeFakeBridge({ methods: { getForegroundApp: () => { throw timeoutError('slow'); }, listCrashes: () => start } });
    const r = await readAfterStop({ bridge: fake, platform: 'android', appId: APP, start, needElements: true, limitMs: 100 });
    expect(r).toEqual({ screen: { width: 1280, height: 2856 }, app_in_front: null, elements: null, crash: 'unknown', matched: [], timedOut: true });
    expect(fake.methods()).toEqual(['getScreenSize', 'getForegroundApp']);
  });

  test('a hanging screen-size read stops every later read', async () => {
    const fake = makeFakeBridge({ methods: { getScreenSize: never } });
    const r = await readAfterStop({ bridge: fake, platform: 'android', appId: APP, start, needElements: true, limitMs: 5 });
    expect(r).toEqual({ screen: null, app_in_front: null, elements: null, crash: 'unknown', matched: [], timedOut: true });
    expect(fake.methods()).toEqual(['getScreenSize']);
  });

  test('S35.8: an engine timeout on the first getCrash stops the second', async () => {
    const fake = makeFakeBridge({
      methods: {
        listCrashes: () => [report('a', 'Runner'), report('b', 'Runner')],
        getCrash: () => { throw timeoutError('slow'); },
      },
    });
    const r = await readAfterStop({ bridge: fake, platform: 'ios', appId: APP, start: [], needElements: false, limitMs: 100 });
    expect(r).toMatchObject({ crash: 'unknown', timedOut: true });
    expect(fake.methods().slice(-1)).toEqual(['getCrash']);
    expect(fake.of('getCrash')).toHaveLength(1);
  });

  test('an unreadable screen size answer is null', async () => {
    const fake = makeFakeBridge({ screenSize: 'weird', methods: { listCrashes: () => start } });
    const r = await readAfterStop({ bridge: fake, platform: 'android', appId: APP, start, needElements: false, limitMs: 100 });
    expect(r.screen).toBeNull();
  });
});

describe('readCrashBaseline', () => {
  test('the list when it was read', async () => {
    const fake = makeFakeBridge({ methods: { listCrashes: () => [report('r1', APP)] } });
    await expect(readCrashBaseline({ bridge: fake, limitMs: 100 })).resolves.toEqual([report('r1', APP)]);
    expect(fake.methods()).toEqual(['listCrashes']);
  });

  test('null when absent, thrown or timed out', async () => {
    await expect(readCrashBaseline({ bridge: {}, limitMs: 100 })).resolves.toBeNull();
    const thrown = makeFakeBridge({ methods: { listCrashes: () => { throw new CrashListUnverifiableError(); } } });
    await expect(readCrashBaseline({ bridge: thrown, limitMs: 100 })).resolves.toBeNull();
    const hung = makeFakeBridge({ methods: { listCrashes: never } });
    await expect(readCrashBaseline({ bridge: hung, limitMs: 5 })).resolves.toBeNull();
  });
});
