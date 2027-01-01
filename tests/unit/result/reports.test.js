'use strict';

// The report registry (src/result/reports.js, #437) is the one place a format
// is wired: each entry must reach `glight run`'s frozen data and be accepted by
// `glight result export`.

const fs = require('fs');
const os = require('os');
const path = require('path');

const { REPORTS, REPORT_FORMATS, reportFor } = require('../../../src/result/reports');
const { RUN_DATA_KEYS } = require('../../../src/run/summary');
const { handleResultExport } = require('../../../src/cli');

test('registers junit then html, the order glight run writes them', () => {
  expect(REPORTS.map((r) => r.format)).toEqual(['junit', 'html']);
  expect(REPORT_FORMATS).toEqual(['junit', 'html']);
});

test.each(REPORTS.map((r) => [r.format, r]))('%s: its dataKey is a key of the run data', (format, report) => {
  expect(RUN_DATA_KEYS).toContain(report.dataKey);
});

test('the run data carries a path key for every report and no other *_path but result_path', () => {
  const reportKeys = RUN_DATA_KEYS.filter((k) => k.endsWith('_path') && k !== 'result_path');
  expect(reportKeys).toEqual(REPORTS.map((r) => r.dataKey));
});

test('flags, options, data keys and document keys are unique', () => {
  for (const field of ['format', 'flag', 'option', 'dataKey', 'documentKey']) {
    const values = REPORTS.map((r) => r[field]);
    expect(new Set(values).size).toBe(values.length);
  }
});

test('reportFor finds only own entries', () => {
  expect(reportFor('junit')).toBe(REPORTS[0]);
  expect(reportFor('constructor')).toBeUndefined();
  expect(reportFor('toString')).toBeUndefined();
});

describe('every registered format is accepted by result export', () => {
  let root;
  const RUN_ID = 'run_20260101_000001';
  beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-reports-'));
    const dir = path.join(root, '.glight', 'results');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, `${RUN_ID}.json`),
      JSON.stringify({ run_id: RUN_ID, scenario_id: 's', status: 'passed', steps_executed: [], assertion_results: [] })
    );
  });
  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

  test.each(REPORTS.map((r) => [r.format, r]))('%s', (format, report) => {
    const r = handleResultExport({ projectRoot: root, cwd: root }, { runIds: [RUN_ID], format });
    expect(r.exitKind).toBe('ok');
    expect(typeof r.envelope.data[report.documentKey]).toBe('string');
  });
});

// #617 S21: a result written before adjustments existed (3.4: no
// `adjustments` key) reads as having none everywhere, without an error, and
// its reports are the bytes the 3.4 renderers wrote (bytes/pre-adjustments.*,
// rendered by the renderers of the commit before the #617 report change).
describe('a 3.4 result with no adjustments key (#617 S21)', () => {
  const { toHtml } = require('../../../src/result/html');
  const { toJUnit } = require('../../../src/result/junit');
  const { runData } = require('../../../src/run/summary');
  const { handleSuite } = require('../../../src/run/suite/handle');
  const FIXTURE = path.join(__dirname, 'fixtures', 'pre-adjustments.json');
  const BYTES = path.join(__dirname, 'bytes');
  const OLD = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
  const bytes = (file) => fs.readFileSync(path.join(BYTES, file), 'utf8');

  let root;
  beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-reports-34-'));
    fs.mkdirSync(path.join(root, '.glight', 'results'), { recursive: true });
    fs.writeFileSync(path.join(root, '.glight', 'results', `${OLD.run_id}.json`), JSON.stringify(OLD));
  });
  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

  test('the fixture is a 3.4 file: no adjustments key', () => {
    expect(OLD).not.toHaveProperty('adjustments');
  });

  test('HTML and JUnit: the 3.4 bytes, no badge, no property', () => {
    expect(toHtml([OLD]).html).toBe(bytes('pre-adjustments.html'));
    expect(toJUnit([OLD]).xml).toBe(bytes('pre-adjustments.junit.xml'));
    expect(toHtml([OLD]).html).not.toContain('adjustment');
    expect(toJUnit([OLD]).xml).not.toContain('adjustment');
  });

  test.each(REPORTS.map((r) => [r.format, r]))('result export --format %s: ok, the same document', (format, report) => {
    const r = handleResultExport({ projectRoot: root, cwd: root }, { runIds: [OLD.run_id], format });
    expect(r.exitKind).toBe('ok');
    expect(r.envelope.data[report.documentKey]).toBe(bytes(`pre-adjustments.${format === 'junit' ? 'junit.xml' : 'html'}`));
  });

  test('the run summary counts zero for every kind', () => {
    const data = runData(OLD, { projectRoot: root, resultFile: path.join(root, 'r.json') });
    expect(data.adjustments.total).toBe(0);
    expect(Object.values(data.adjustments).every((n) => n === 0)).toBe(true);
  });

  test('the suite reads its count as 0 and no pass as adjusted', async () => {
    const replay = async (_d, input) => ({
      result: OLD, exitKind: 'ok', hints: [], timeoutHint: null,
      data: { run_id: input.runId, status: 'passed', result_path: 'r.json', duration_seconds: 1 },
    });
    const selected = [{ scenario: { scenario_id: 'login_flow' }, file: path.join(root, 'login_flow.json'), sha256: 'x' }];
    const r = await handleSuite({ projectRoot: root, now: () => new Date(0), replay }, { selected });
    expect(r.envelope.data.scenarios[0].adjustments).toBe(0);
    expect(r.envelope.data.totals.passed_with_adjustments).toBe(0);
  });
});
