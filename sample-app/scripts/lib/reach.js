'use strict';

// `run.auto_reach` in the real-device E2E (#622).
//
// A scenario tagged `auto_reach` taps something listed off screen without a
// scroll step, so it runs with the workspace's `run.auto_reach` on and must
// record exactly one `reached` adjustment with at least one swipe. Every other
// scenario must record none. The setting is workspace-wide and the suite runs
// every scenario at once, so the suite runs with it on when any scenario in it
// is tagged, which also checks it changes nothing for the others.

const AUTO_REACH_TAG = 'auto_reach';
const REACHED = 'reached';

const hasTag = (tags) => Array.isArray(tags) && tags.includes(AUTO_REACH_TAG);
const wantsAutoReach = (scenario) => hasTag(scenario && scenario.tags);
const suiteNeedsAutoReach = (scenarios) => scenarios.some(wantsAutoReach);

// Run `work` with run.auto_reach set when `on`, and unset it afterwards,
// whatever the outcome. `run` is the shim's (lib/glight.js).
async function withAutoReach(run, on, work) {
  if (!on) return work();
  try {
    await run(['config', 'set', 'run.auto_reach', 'true']);
    return await work();
  } finally {
    await run(['config', 'unset', 'run.auto_reach']);
  }
}

// The `reached` entries of a result file; none when it has no adjustments.
const reachedIn = (result) => ((result && result.adjustments) || []).filter((e) => e && e.kind === REACHED);

const expectation = (tagged) => `expected ${tagged ? 1 : 0} (${tagged ? '' : 'not '}tagged ${AUTO_REACH_TAG})`;

// Problems with one standalone run: `data` is the `glight run` envelope data
// (its adjustments are counts by kind), `result` the result file it wrote.
function reachProblems({ scenarioId, tags, data, result }) {
  const tagged = hasTag(tags);
  const want = tagged ? 1 : 0;
  const count = (data && data.adjustments && data.adjustments[REACHED]) || 0;
  const entries = reachedIn(result);
  const problems = [];
  if (count !== want) {
    problems.push(`${scenarioId}: run data.adjustments.${REACHED} is ${count}, ${expectation(tagged)}`);
  }
  if (entries.length !== want) {
    problems.push(`${scenarioId}: result file has ${entries.length} \`${REACHED}\` adjustment(s), ${expectation(tagged)}`);
  } else if (tagged && !(entries[0].swipes >= 1)) {
    problems.push(`${scenarioId}: the \`${REACHED}\` adjustment has swipes ${entries[0].swipes}, expected at least 1`);
  }
  return problems;
}

// Problems with the suite. Its entries carry only an adjustments total
// (src/run/suite/summary.js), so each scenario's kinds are read from the result
// file its entry names: `readResult(result_path)` answers it parsed, or null.
// `tagged` is the Set of tagged ids. A scenario the suite did not run recorded
// none. A suite with no scenarios is suiteProblems' to report.
function suiteReachProblems({ data, requested, tagged, readResult }) {
  if (!data || !Array.isArray(data.scenarios)) return [];
  const problems = [];
  for (const id of requested) {
    const entry = data.scenarios.find((s) => s.scenario_id === id);
    const file = entry && entry.result_path;
    const result = file ? readResult(file) : null;
    if (file && !result) {
      problems.push(`${id}: suite result file ${JSON.stringify(file)} is missing`);
      continue;
    }
    const count = reachedIn(result).length;
    if (count !== (tagged.has(id) ? 1 : 0)) {
      problems.push(`${id}: suite result has ${count} \`${REACHED}\` adjustment(s), ${expectation(tagged.has(id))}`);
    }
  }
  return problems;
}

module.exports = {
  AUTO_REACH_TAG, wantsAutoReach, suiteNeedsAutoReach, withAutoReach, reachProblems, suiteReachProblems,
};
