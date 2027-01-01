'use strict';

// #618 S44: an agent that replays a scenario itself writes `failure_evidence`
// only through `--evidence --scenario <path>` on `glight result add-step` and
// `glight result add-assertion`, so the execute guide must tell it when, in
// 4.2 (a manual replay) and in section 3 (finishing an incomplete run). Read
// from the EMITTED guide (placeholders filled), each instruction in the
// section it belongs to, so removing or moving any one fails here.

const { emitGuide } = require('../../src/guide/emitter');
const { requireSection } = require('./markdown');
const { EVIDENCE_USAGE } = require('../../src/result/agent-evidence');

const out = emitGuide('execute');
const manual = requireSection(out, '### 4. Manual per-step replay', 'execute guide');
const needsAgent = requireSection(out, '### 3. Handle needs_agent', 'execute guide');

// One line per instruction: each pattern must match within a single line,
// so two halves of different sentences cannot satisfy it.
const lineMatching = (text, pattern) => text.split('\n').find((line) => pattern.test(line)) || null;

// The options the guide teaches are the ones the refusals' hints name.
const usage = EVIDENCE_USAGE.replace('<path>', '<scenario path>');
const USAGE = usage.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const SECTION_4 = [
  ['the failing add-step carries --evidence --scenario',
    new RegExp(`glight result add-step --run-id <run id> --step-id <id> --status fail[^\\n]*${USAGE}`)],
  ['the add-assertion of a verdict glight assert decided false carries --evidence --scenario',
    new RegExp(`\`glight result add-assertion\` of a verdict \`glight assert\` decided false: \`glight result add-assertion [^\\n]*--pass false[^\\n]*${USAGE}`)],
  ['record right after the failure screenshot and before any other device verb',
    /right after the failure screenshot and before any other device verb/],
  ['glight reads the facts itself and the agent never types one', /glight reads the facts itself[^\n]*You never type a fact/],
  ['recording never changes the outcome', /Recording it never changes the outcome/],
  ['crash reads unknown unless glight run started the run', /`crash` reads `unknown` unless `glight run` started the run/],
  ['the app in front is not proof that the app closed',
    /app in front is not proof that the app closed: the home screen can be named while a permission dialog shows/],
  ['an inner step is named by its expanded id', /sub-step of a subscenario call, pass its expanded id/],
];

const SECTION_3 = [
  ['a step that fails there is recorded with --evidence --scenario, right after the failure screenshot',
    new RegExp(`fails, or \`glight assert\` decides one of its verdicts false[^\\n]*${USAGE}[^\\n]*right after the failure screenshot and before any other device verb`)],
  ['glight reads the facts and recording never changes the outcome', /glight reads the facts itself, you never type one, and recording never changes the outcome/],
  ['the app in front is not proof that the app closed', /app in front is still not proof that the app closed/],
];

describe('the execute guide teaches the agent path of failure evidence (#618)', () => {
  test('the usage the guide teaches is the refusal hints\' --evidence --scenario', () => {
    expect(usage).toBe('--evidence --scenario <scenario path>');
  });

  test.each(SECTION_4)('section 4: %s', (_name, pattern) => {
    expect(lineMatching(manual, pattern)).not.toBeNull();
  });

  test.each(SECTION_3)('section 3: %s', (_name, pattern) => {
    expect(lineMatching(needsAgent, pattern)).not.toBeNull();
  });
});
