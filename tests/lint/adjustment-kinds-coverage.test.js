'use strict';

// #617 S33: the adjustment kinds are one closed list (src/result/adjustment-kinds.js),
// and every output shows each of them. For EVERY row of ADJUSTMENT_KINDS
// (iterated, never a hand list), a passing result with one entry of that kind
// must show the kind in `glight run`'s hint and --human, in `result
// finalize`'s hint, in the HTML and JUnit reports, and be counted by the
// suite (a count above zero and a pass that needed adjustments). The store
// refuses a kind not in the table; the kinds `--adjustment` accepts per verb
// are exactly the table's rows for that verb, and every derived or none kind
// is refused; the schema's kind enum is the table.
//
// Each check is a function over its inputs (rows, outputs, parser), so the
// guard is shown red for the failures it exists for: a row no output can
// show, an output that stops showing one, a parser that accepts a refused kind.

const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  ADJUSTMENT_KINDS, ADJUSTMENT_VERBS, adjustmentCounts,
} = require('../../src/result/adjustment-kinds');
const { parseAdjustment } = require('../../src/result/flags');
const { ResultStore } = require('../../src/result/store');
const { runData } = require('../../src/run/summary');
const { runEnvelope } = require('../../src/run/handle');
const { renderRunHuman } = require('../../src/output/run-human');
const { suiteData, totalsSentence } = require('../../src/run/suite/summary');
const { renderSuiteHuman } = require('../../src/output/suite-human');
const { toHtml } = require('../../src/result/html');
const { toJUnit } = require('../../src/result/junit');
const { handleResultFinalize } = require('../../src/cli');

const SCHEMA = JSON.parse(fs.readFileSync(path.join(__dirname, '../../src/schemas/result_schema.json'), 'utf8'));
const BASE = JSON.parse(fs.readFileSync(path.join(__dirname, '../unit/result/fixtures/pre-adjustments.json'), 'utf8'));

const projectRoot = path.join(os.tmpdir(), 'glight-kinds-coverage');
const STEP = BASE.steps_executed[0].step_id;
const ASSERTION = BASE.assertion_results[0];

// One entry of a kind, on a step, or on an assertion for the kinds
// add-assertion takes (the screenshot kinds); `by` the agent's when the
// table says the agent records it.
function entryOf(row) {
  const onAssertion = row.agent === 'assertion';
  return {
    step_id: onAssertion ? ASSERTION.step_id : STEP,
    assertion_id: onAssertion ? ASSERTION.assertion_id : null,
    kind: row.kind,
    message: `coverage message for ${row.kind}`,
    by: row.by === 'agent' ? 'agent' : 'glight',
  };
}

const withList = (adjustments) => ({ ...BASE, adjustments });
const occurrences = (text, word) => (String(text || '').match(new RegExp(`\\b${word}\\b`, 'g')) || []).length;

// `glight run`'s envelope and --human for a finalized result, through the
// code handleRun uses.
function runOutputs(result) {
  const data = runData(result, { projectRoot, resultFile: path.join(projectRoot, 'r.json') });
  const envelope = runEnvelope({ result, data, exitKind: 'ok', hints: [] }, { projectRoot });
  return { envelope, human: renderRunHuman(envelope, { adjustments: result.adjustments || [] }) };
}

// The suite's data, totals sentence and --human for one scenario that ran to
// this result, its count taken as src/run/suite/handle.js takes it.
function suiteOutputs(result) {
  const scenario = {
    scenario_id: result.scenario_id, file: 's.json', run_id: result.run_id, status: result.status,
    result_path: 'r.json', error_kind: null, adjustments: adjustmentCounts(result.adjustments).total,
  };
  const data = suiteData([scenario], { durationSeconds: 1 });
  return { data, sentence: totalsSentence(data.totals), human: renderSuiteHuman({ ok: true, data }) };
}

// Every output that must show a kind: a name, and whether the result with
// the entry shows the kind where the result without it does not.
const OUTPUTS = [
  ['glight run hint', (r) => runOutputs(r).envelope.hint, 'word'],
  // Without its `hint:` line, which repeats the hint checked above: the
  // --human lines of their own must show the kind.
  ['glight run --human', (r) => runOutputs(r).human.split('\n').filter((l) => !l.startsWith('hint: ')).join('\n'), 'word'],
  ['HTML report', (r) => toHtml([r]).html, 'word'],
  ['JUnit report', (r) => toJUnit([r]).xml, 'word'],
  ['glight suite data', (r) => suiteOutputs(r).data, 'counted'],
  ['glight suite totals and --human', (r) => `${suiteOutputs(r).sentence}\n${suiteOutputs(r).human}`, 'adjustment words'],
];

function shows(mode, render, row) {
  const none = render(withList([]));
  const one = render(withList([entryOf(row)]));
  if (mode === 'word') return occurrences(one, row.kind) > occurrences(none, row.kind);
  if (mode === 'counted') {
    return one.scenarios[0].adjustments > 0 && one.totals.passed_with_adjustments === 1 && none.totals.passed_with_adjustments === 0;
  }
  return occurrences(one, 'adjustments?') > occurrences(none, 'adjustments?');
}

// [kind, output] for every row an output does not show.
function outputGaps(rows, outputs) {
  const gaps = [];
  for (const row of rows) {
    for (const [name, render, mode] of outputs) {
      if (!shows(mode, render, row)) gaps.push(`${row.kind}: ${name}`);
    }
  }
  return gaps;
}

// Per verb, the kinds the parser accepts among every kind in the table (plus
// one the table does not have), against the rows the table gives that verb;
// and any derived or none kind accepted anywhere.
function parserGaps(rows, parse) {
  const gaps = [];
  const candidates = [...rows.map((r) => r.kind), 'not_a_kind'];
  for (const [verb, { agent, type }] of Object.entries(ADJUSTMENT_VERBS)) {
    const accepted = candidates.filter((kind) => !parse(`${kind}:message`, verb, { assertionType: type || undefined }).error);
    const expected = rows.filter((r) => r.agent === agent).map((r) => r.kind);
    if (JSON.stringify(accepted) !== JSON.stringify(expected)) gaps.push(`${verb} accepts ${accepted.join(',')} not ${expected.join(',')}`);
    for (const r of rows.filter((x) => x.agent === 'derived' || x.agent === 'none')) {
      if (accepted.includes(r.kind)) gaps.push(`${verb} accepts ${r.agent} kind ${r.kind}`);
    }
  }
  return gaps;
}

describe('every adjustment kind reaches every output (#617 S33)', () => {
  test('the table is not empty, so the sweeps below read something', () => {
    expect(ADJUSTMENT_KINDS.length).toBeGreaterThan(0);
  });

  test('each kind is shown by the run hint and --human, the suite, the HTML and the JUnit', () => {
    expect(outputGaps(ADJUSTMENT_KINDS, OUTPUTS)).toEqual([]);
  });

  test.each(ADJUSTMENT_KINDS.map((r) => [r.kind, r]))('result finalize names %s in a passing run\'s hint', (kind, row) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-kinds-finalize-'));
    const runId = 'run_20270101_150000';
    const store = new ResultStore({ runId, scenarioId: 's', projectRoot: root });
    store.addStep({ step_id: STEP, status: 'pass' });
    store.addAdjustment(entryOf(row));
    const f = handleResultFinalize({ resultStoreFactory: (o) => new ResultStore(o), projectRoot: root }, { runId, duration: 1 });
    expect(f.exitKind).toBe('ok');
    expect(occurrences(f.envelope.hint, kind)).toBeGreaterThan(0);
    fs.rmSync(root, { recursive: true, force: true });
  });

  test('the store refuses a kind not in the table, and writes nothing', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-kinds-store-'));
    const store = new ResultStore({ runId: 'run_20270101_150001', scenarioId: 's', projectRoot: root });
    expect(() => store.addAdjustment({ step_id: 's', kind: 'not_a_kind', message: 'x' })).toThrow(/unknown adjustment kind/);
    expect(fs.existsSync(path.join(root, '.glight', 'results', 'run_20270101_150001.json'))).toBe(false);
    fs.rmSync(root, { recursive: true, force: true });
  });

  test('--adjustment accepts, per verb, exactly the table\'s rows for it, and never a derived or none kind', () => {
    expect(parserGaps(ADJUSTMENT_KINDS, parseAdjustment)).toEqual([]);
  });

  test('the schema\'s kind enum is the table, in order', () => {
    expect(SCHEMA.properties.adjustments.items.properties.kind.enum).toEqual(ADJUSTMENT_KINDS.map((r) => r.kind));
  });
});

// An adjustment on an inner step (#617): a subscenario call's inner step
// (`<call id>.<inner id>`) and an inline sub-step. No step card of its own
// carries it, so the HTML shows it only in the run's list, and hiding a kind
// there must be caught. The screenshot kinds are on assertions, never on a
// step, so they are not swept here.
const CALL = BASE.steps_executed[0].step_id;
const PARENT = BASE.steps_executed[1].step_id;
const INNER = Object.freeze({ subscenario: `${CALL}.inner_tap`, inline: `${PARENT}_child` });
const subEntry = (step_id) => ({ step_id, status: 'passed', screenshot: null, error_message: null });
const STEP_ROWS = ADJUSTMENT_KINDS.filter((row) => row.agent !== 'assertion');

function withInner(adjustments) {
  const steps = BASE.steps_executed.map((step) => {
    if (step.step_id === CALL) return { ...step, sub_steps_executed: [subEntry(INNER.subscenario)] };
    if (step.step_id === PARENT) return { ...step, sub_steps_executed: [subEntry(INNER.inline)] };
    return step;
  });
  return { ...BASE, steps_executed: steps, adjustments };
}

const innerEntry = (row, where) => ({
  step_id: INNER[where], assertion_id: null, kind: row.kind, message: `inner message for ${row.kind}`, by: 'glight',
});

// [kind on where] for every step row the HTML does not show on an inner step.
function innerHtmlGaps(rows, render) {
  const gaps = [];
  for (const row of rows) {
    for (const where of Object.keys(INNER)) {
      const none = render(withInner([]));
      const one = render(withInner([innerEntry(row, where)]));
      if (!(occurrences(one, row.kind) > occurrences(none, row.kind))) gaps.push(`${row.kind} on ${where}`);
    }
  }
  return gaps;
}

const htmlOf = (result) => toHtml([result]).html;

describe('an adjustment on an inner step reaches the HTML run list (#617)', () => {
  test('the fixture has a subscenario call and an inline parent, and the sweep reads rows', () => {
    const { isCallEntry } = require('../../src/result/report-context');
    const [call, parent] = withInner([]).steps_executed;
    expect(isCallEntry(call)).toBe(true);
    expect(isCallEntry(parent)).toBe(false);
    expect(STEP_ROWS.length).toBeGreaterThan(0);
  });

  test('each step kind on a subscenario inner step and on an inline sub-step is shown', () => {
    expect(innerHtmlGaps(STEP_ROWS, htmlOf)).toEqual([]);
  });

  test('the run list is the only place it is shown: without the list the kind is gone', () => {
    const withoutList = (result) => htmlOf(result).replace(/<h3>Adjustments \(\d+\)<\/h3><ul class="adjustments">.*?<\/ul>/s, '');
    expect(innerHtmlGaps(STEP_ROWS, withoutList)).toHaveLength(STEP_ROWS.length * Object.keys(INNER).length);
  });
});

describe('guards the guard', () => {
  test('a row no output can show is reported (a kind added to the table alone)', () => {
    const fake = Object.freeze({ kind: 'zz_new_kind', agent: 'none', by: null, refusal: 'x' });
    const gaps = outputGaps([fake], OUTPUTS);
    // The hint counts only the table's kinds, so a row the outputs do not
    // know is missing there.
    expect(gaps).toContain('zz_new_kind: glight run hint');
  });

  test('an output that stops showing one kind is reported', () => {
    const [victim] = ADJUSTMENT_KINDS;
    const dropping = (render) => (r) => render({ ...r, adjustments: (r.adjustments || []).filter((e) => e.kind !== victim.kind) });
    const broken = OUTPUTS.map(([name, render, mode]) => (name === 'JUnit report' ? [name, dropping(render), mode] : [name, render, mode]));
    expect(outputGaps(ADJUSTMENT_KINDS, broken)).toContain(`${victim.kind}: JUnit report`);
  });

  test('a parser that accepts a none or derived kind is reported', () => {
    const lenient = (spec, verb, opts) => {
      const kind = spec.slice(0, spec.indexOf(':'));
      return ['retried', 'app_refocused'].includes(kind) ? { value: { kind } } : parseAdjustment(spec, verb, opts);
    };
    const gaps = parserGaps(ADJUSTMENT_KINDS, lenient);
    expect(gaps).toEqual(expect.arrayContaining(['add-step accepts derived kind retried', 'add-step accepts none kind app_refocused']));
  });

  test('an HTML list that hides one kind on an inner step is reported', () => {
    const [victim] = STEP_ROWS;
    const hiding = (result) => htmlOf(result).replace(new RegExp(`<li><strong>${victim.kind}</strong>.*?</li>`, 'gs'), '');
    expect(innerHtmlGaps(STEP_ROWS, hiding)).toEqual([`${victim.kind} on subscenario`, `${victim.kind} on inline`]);
  });
});
