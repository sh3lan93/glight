'use strict';

// #617 S32: an agent that drives the steps itself produces a run's
// adjustments only through how it records each step, so the execute guide
// must tell it each one, and tell it to list them in the summary. Read from
// the EMITTED guide (placeholders filled), each instruction in the section it
// belongs to, so removing or moving any one fails here.

const { emitGuide } = require('../../src/guide/emitter');
const { requireSection } = require('./markdown');
const { acceptedKinds } = require('../../src/result/adjustment-kinds');

const out = emitGuide('execute');
const manual = requireSection(out, '### 4. Manual per-step replay', 'execute guide');
const summary = requireSection(out, '### 8. Present the Summary', 'execute guide');

// One sentence-level line per instruction: each pattern must match within a
// single line, so two halves of different sentences cannot satisfy it.
const lineMatching = (text, pattern) => text.split('\n').find((line) => pattern.test(line)) || null;

const SECTION_4 = [
  ['--attempts for every step that needed more than one attempt', /`--attempts <n>` for every step that needed more than one attempt/],
  ['a step optional or on_failure: skip let go: --status skipped with its --error-message',
    /`optional: true` or `on_failure: "skip"` let go[^\n]*`--status skipped` with its `--error-message`/],
  ['a condition skip: --status skipped with no --error-message', /condition was false as `--status skipped` with no `--error-message`/],
  ['first_of_many when several on-screen elements matched and the first was used',
    /several on-screen elements matched the target and you used the first, add `--adjustment first_of_many:<message>`/],
  ['copy the Record it: command of glight assert screenshot_match whole, with its --adjustment options',
    /copy the `Record it:` command that `glight assert screenshot_match` prints whole, including its `--adjustment` options/],
];

const SECTION_8 = [
  ['list a passing run\'s adjustments, one per line, from the result\'s adjustments, on both paths',
    /When the run passed, list its adjustments[^\n]*one per line, read from the result's `adjustments`[^\n]*whether `glight run` or you drove the steps/],
];

describe('the execute guide teaches the agent path of adjustments (#617)', () => {
  test.each(SECTION_4)('section 4: %s', (_name, pattern) => {
    expect(lineMatching(manual, pattern)).not.toBeNull();
  });

  test.each(SECTION_8)('section 8: %s', (_name, pattern) => {
    expect(lineMatching(summary, pattern)).not.toBeNull();
  });

  // The kind the agent types is the one the add-step parser accepts; a
  // renamed kind would leave the guide teaching a refused option.
  test('every kind add-step accepts is the one the guide teaches, and only that', () => {
    const taught = [...manual.matchAll(/--adjustment "?([a-z_]+):/g)].map((m) => m[1]);
    expect([...new Set(taught)]).toEqual(acceptedKinds('add-step'));
  });
});
