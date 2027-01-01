'use strict';

// The two private keys a finalized result of #618 may hold (the user's
// decision of 2027-01-01): `_crash_baseline`, the start crash list an
// incomplete run keeps for the agent that finishes it, and
// `_failure_evidence`, agent evidence that is not due yet. Three things are
// pinned here:
//   (a) the reports (HTML, JUnit) and the exports (`glight result export`,
//       and the result a finalize hands back, which `result finalize`'s
//       envelope carries) show neither key;
//   (b) both are masked like the rest of the result;
//   (c) results written by older versions are read as before.

const fs = require('fs');
const os = require('os');
const path = require('path');

const { ResultStore, readFinalizedResult, resultFile } = require('../../../src/result/store');
const { toHtml } = require('../../../src/result/html');
const { toJUnit } = require('../../../src/result/junit');
const { REPORTS } = require('../../../src/result/reports');
const { handleResultExport } = require('../../../src/cli');
const { makeRedactor } = require('../../../src/run/secrets');
const { workspaceDir } = require('../../../src/workspace/layout');

const RUN_ID = 'run_20270101_120000';
const PRIVATE_KEYS = ['_crash_baseline', '_failure_evidence'];
const NEW_KEYS = ['failure_evidence', ...PRIVATE_KEYS];
const BASELINE_MARK = 'BASELINE-PROCESS-MARK';
const WAITING_MARK = 'WAITING-EVIDENCE-MARK';

const tmpRoot = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-private-keys-'));
  fs.mkdirSync(path.join(workspaceDir(root), 'results'), { recursive: true });
  return root;
};
const fileOf = (root, runId = RUN_ID) => JSON.parse(fs.readFileSync(resultFile(root, runId), 'utf8'));

const evidenceEntry = (text) => ({
  step_id: 'tap_checkout', assertion_id: null, by: 'agent', timed_out: false, target_state: 'not_listed',
  elements: [{ text, label: null, type: 'Button', bounds: [0, 0, 10, 10] }], elements_truncated: false,
});
const ROOT = { screen: { width: 1080, height: 2400 }, app_in_front: 'com.example.app', app_expected: 'com.example.app', crash: 'unknown' };

// A finalized incomplete run that holds both private keys: a pending
// assertion keeps it incomplete, with agent evidence waiting and the start
// crash list kept.
function incompleteRun(root, { redact = null, baselineProcess = BASELINE_MARK, elementText = WAITING_MARK } = {}) {
  const store = new ResultStore({ runId: RUN_ID, scenarioId: 'checkout', projectRoot: root, redact });
  store.setCrashBaseline([{ id: 'r1', process: baselineProcess, timestamp: '2027-01-01T12:00:00Z' }]);
  store.addStep({ step_id: 'open', status: 'passed' });
  store.addAssertion({ step_id: 'open', assertion_id: 'looks_right', type: 'visual', status: 'needs_agent' });
  store.recordFailureEvidence({ root: ROOT, entry: evidenceEntry(elementText) });
  return { store, result: store.finalize({}) };
}

describe('(a) the reports and the exports show neither private key', () => {
  let root;
  let returned;
  beforeAll(() => {
    root = tmpRoot();
    ({ result: returned } = incompleteRun(root));
  });
  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

  test('the file on disk holds both keys, with their text (the precondition)', () => {
    const file = fileOf(root);
    expect(file.status).toBe('incomplete');
    expect(Object.keys(file)).toEqual(expect.arrayContaining(PRIVATE_KEYS));
    expect(JSON.stringify(file)).toContain(BASELINE_MARK);
    expect(JSON.stringify(file)).toContain(WAITING_MARK);
  });

  test('the result finalize hands back (what `result finalize` puts in its envelope) has neither', () => {
    for (const key of PRIVATE_KEYS) expect(returned).not.toHaveProperty(key);
    expect(JSON.stringify(returned)).not.toMatch(new RegExp(`${BASELINE_MARK}|${WAITING_MARK}`));
  });

  test('readFinalizedResult, the one reader of a finalized file, returns neither', () => {
    const { result } = readFinalizedResult(root, RUN_ID);
    for (const key of PRIVATE_KEYS) expect(result).not.toHaveProperty(key);
    expect(result.status).toBe('incomplete');
  });

  test('the HTML and JUnit reports of the file as written carry no text from either key', () => {
    const asWritten = fileOf(root);
    for (const document of [toHtml([asWritten]).html, toJUnit([asWritten]).xml]) {
      expect(document).not.toContain(BASELINE_MARK);
      expect(document).not.toContain(WAITING_MARK);
      expect(document).not.toContain('_crash_baseline');
      expect(document).not.toContain('_failure_evidence');
      expect(document).not.toContain('failure evidence');
    }
  });

  test.each(REPORTS.map((r) => [r.format, r]))('result export --format %s carries no text from either key', (format, report) => {
    const r = handleResultExport({ projectRoot: root, cwd: root }, { runIds: [RUN_ID], format });
    expect(r.exitKind).toBe('ok');
    const document = r.envelope.data[report.documentKey];
    expect(typeof document).toBe('string');
    expect(JSON.stringify(r.envelope)).not.toMatch(new RegExp(`${BASELINE_MARK}|${WAITING_MARK}|_crash_baseline|_failure_evidence`));
  });

  test('once the run fails, the waiting evidence is public and the crash list is gone', () => {
    const failRoot = tmpRoot();
    incompleteRun(failRoot);
    const reopened = new ResultStore({ runId: RUN_ID, projectRoot: failRoot });
    reopened.addAssertion({ step_id: 'open', assertion_id: 'looks_right', type: 'visual', status: 'failed' });
    const failed = reopened.finalize({});
    expect(failed.status).toBe('failed');
    const file = fileOf(failRoot);
    for (const doc of [failed, file]) {
      for (const key of PRIVATE_KEYS) expect(doc).not.toHaveProperty(key);
      expect(JSON.stringify(doc)).not.toContain(BASELINE_MARK);
    }
    expect(file.failure_evidence.failures[0].by).toBe('agent');
    // The report shows the line, never the element text.
    expect(toHtml([file]).html).toContain('failure evidence: ');
    expect(toHtml([file]).html).not.toContain(WAITING_MARK);
    expect(toJUnit([file]).xml).not.toContain(WAITING_MARK);
    fs.rmSync(failRoot, { recursive: true, force: true });
  });
});

describe('(b) both private keys are masked like the rest of the result', () => {
  const SECRET = 'hunter2-private';

  test('a secret in a baseline process name and in waiting evidence element text is masked on disk, in progress and finalized', () => {
    const root = tmpRoot();
    const { redactDeep } = makeRedactor(new Set([SECRET]));
    const store = new ResultStore({ runId: RUN_ID, scenarioId: 'checkout', projectRoot: root, redact: redactDeep });
    store.setCrashBaseline([{ id: 'r1', process: `com.example.${SECRET}`, timestamp: null }]);
    store.recordFailureEvidence({ root: ROOT, entry: evidenceEntry(`typed ${SECRET}`) });
    const inProgress = fs.readFileSync(resultFile(root, RUN_ID), 'utf8');
    expect(inProgress).not.toContain(SECRET);
    expect(JSON.parse(inProgress)._crash_baseline[0].process).toBe('com.example.***');

    store.addStep({ step_id: 'open', status: 'passed' });
    store.addAssertion({ step_id: 'open', assertion_id: 'looks_right', type: 'visual', status: 'needs_agent' });
    store.finalize({});
    const raw = fs.readFileSync(resultFile(root, RUN_ID), 'utf8');
    const file = JSON.parse(raw);
    expect(file.status).toBe('incomplete');
    expect(raw).not.toContain(SECRET);
    expect(file._crash_baseline[0].process).toBe('com.example.***');
    expect(file._failure_evidence.failures[0].elements[0].text).toBe('typed ***');
    fs.rmSync(root, { recursive: true, force: true });
  });
});

describe('(c) results written by older versions are read as before', () => {
  const BYTES = path.join(__dirname, 'bytes');
  const bytes = (file) => fs.readFileSync(path.join(BYTES, file), 'utf8');
  // A 3.4 result (written before #617 and #618) and its reports as the 3.4
  // renderers wrote them (see reports.test.js, #617 S21).
  const OLD = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'pre-adjustments.json'), 'utf8'));
  // The report fixtures written before #618 (every one but rich.json); their
  // committed bytes/ documents predate #618 too, and report-bytes.test.js pins
  // each one byte for byte.
  const FIXTURES = path.join(__dirname, 'fixtures');
  const EARLIER = fs.readdirSync(FIXTURES).filter((f) => f.endsWith('.json') && f !== 'rich.json')
    .map((f) => [f, JSON.parse(fs.readFileSync(path.join(FIXTURES, f), 'utf8'))]);

  test('the fixtures predate #618: none of its keys', () => {
    expect(EARLIER.length).toBeGreaterThan(1);
    for (const old of [OLD, ...EARLIER.map(([, r]) => r)]) {
      for (const key of NEW_KEYS) expect(old).not.toHaveProperty(key);
    }
  });

  test('HTML and JUnit render the bytes they did before, with no evidence line', () => {
    expect(toHtml([OLD]).html).toBe(bytes('pre-adjustments.html'));
    expect(toJUnit([OLD]).xml).toBe(bytes('pre-adjustments.junit.xml'));
    for (const [name, old] of EARLIER) {
      expect(toHtml([old]).html).toBe(bytes(`${name.slice(0, -'.json'.length)}.html`));
      expect(toJUnit([old]).xml).toBe(bytes(`${name.slice(0, -'.json'.length)}.junit.xml`));
    }
    for (const old of [OLD, ...EARLIER.map(([, r]) => r)]) {
      expect(toHtml([old]).html).not.toContain('failure evidence');
      expect(toJUnit([old]).xml).not.toContain('failure evidence');
    }
  });

  test.each([['pre-adjustments.json', OLD], ...EARLIER])('%s loads through readFinalizedResult unchanged', (_label, old) => {
    const root = tmpRoot();
    fs.writeFileSync(resultFile(root, old.run_id), JSON.stringify(old));
    expect(readFinalizedResult(root, old.run_id)).toEqual({ result: old });
    fs.rmSync(root, { recursive: true, force: true });
  });

  test('a 3.4 file re-opened by ResultStore and finalized again gains none of the new keys', () => {
    const root = tmpRoot();
    fs.writeFileSync(resultFile(root, OLD.run_id), JSON.stringify(OLD));
    const store = new ResultStore({ runId: OLD.run_id, projectRoot: root });
    expect(store.failureEvidence()).toBeNull();
    expect(store.crashBaseline()).toBeNull();
    const result = store.finalize({ status: OLD.status, durationSeconds: OLD.duration_seconds });
    const file = fileOf(root, OLD.run_id);
    for (const key of NEW_KEYS) {
      expect(result).not.toHaveProperty(key);
      expect(file).not.toHaveProperty(key);
    }
    expect(file.status).toBe(OLD.status);
    expect(file.steps_executed).toEqual(OLD.steps_executed);
    expect(file.assertion_results).toEqual(OLD.assertion_results);
    fs.rmSync(root, { recursive: true, force: true });
  });
});
