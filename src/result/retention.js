'use strict';

// Results retention (#537): keep the newest N finalized runs of each scenario
// and remove the rest, with everything the run wrote:
//
//   results/<run_id>.json                      the result file (removed last)
//   screenshots/<scenario_id>/<run_id>/        `glight run` step shots, screenshot_match actual/diff
//   screenshots/<run_id>/                      failure captures (its own files only)
//   results/<run_id>/                          the agent's captures (the execute guide)
//
// Each path comes from the builder its writer uses; none is spelled here.
// Never touched: screenshots/reference/ (baselines), screenshots/assert/
// (`glight assert`), reports, memory/. Which runs are stale is the one rule in
// ../observe/retention.js, the same one the run-trace prune uses.
//
// Newest is by the time the run started, which its id names: makeRunId's
// `run_YYYYMMDD_HHMMSS` (UTC), read back by parseRunId. Never the result
// file's mtime for such an id: a finalized run can be re-opened and finalized
// again (an agent deciding its pending assertions), which rewrites the file,
// and the result's metadata.timestamp is rewritten by every finalize too. An
// id not in that format (one the agent chose) falls back to its result file's
// mtime. Both are ms since the epoch, so the two kinds compare on one clock.
// Equal times go to the run id: the greater one counts as newer, as a later
// well-formed id names a later start.
//
// Only a result this tool can vouch for is a candidate: readFinalizedResult's
// finalized result (parses, no `_in_progress`, run_id equal to the file name),
// whose run_id and scenario_id are each a single path segment and neither one
// of ../run/screenshots' RESERVED_SCREENSHOT_DIRS (`reference`, `assert`:
// either would make a run's screenshot dir one of those trees). Anything else is left alone, and not counted.
//
// Every removal goes through safe-fs: a run's paths are all checked before any
// is deleted, so a link anywhere refuses that run whole (reported in
// `refused`) and nothing is followed. A symlinked results/ itself throws its
// UnsafePathError: there is nothing to list.

const fs = require('fs');
const path = require('path');

const { readFinalizedResult, resultsDir, resultFile, resultArtifactsDir } = require('./store');
const { runScreenshotDir, RESERVED_SCREENSHOT_DIRS } = require('../run/screenshots');
const { parseRunId } = require('../run/run-id');
const { failureShotDir } = require('../observe/failure-capture');
const { selectStale, mtimeOf } = require('../observe/retention');
const { pathSegmentRefusal } = require('../util/path-segment');
const { parsePositiveInt } = require('../util/parse-positive-int');
const { safeDir, workspaceTree, removeWorkspaceTree } = require('../workspace/safe-fs');

// A run or scenario id naming a folder under screenshots/ that holds no run
// (the baselines, `glight assert`'s captures) is never a candidate.
const isSafeId = (id) => typeof id === 'string' && pathSegmentRefusal(id) === null
  && !RESERVED_SCREENSHOT_DIRS.includes(id);

// The configured runs to keep per scenario, or null when retention is off (the
// key absent, or a value the config schema would refuse). A JSON number only:
// the schema's integer is never a string, though the --keep flag's may be.
function retentionKeep(config) {
  const block = config && typeof config === 'object' ? config.retention : null;
  const n = block && typeof block === 'object' ? block.runs_per_scenario : undefined;
  return typeof n === 'number' ? parsePositiveInt(n) : null;
}

// When a run started, in ms: the time its id names, else (an id not in
// makeRunId's format) its result file's mtime. See the header.
function runStartedAt(projectRoot, runId) {
  const started = parseRunId(runId);
  return started ? started.getTime() : mtimeOf(resultFile(projectRoot, runId));
}

// Every finalized run in results/ this module may act on, as
// { run_id, scenario_id, at }, greatest run id first (the tie-break the
// stable sort in selectStale keeps). [] when there is no results/ yet.
function finalizedRuns(projectRoot) {
  const dir = resultsDir(projectRoot);
  try {
    safeDir(projectRoot, dir);
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
  const runs = [];
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith('.json')) continue;
    const runId = name.slice(0, -'.json'.length);
    const { result } = readFinalizedResult(projectRoot, runId);
    if (!result || !isSafeId(runId) || !isSafeId(result.scenario_id)) continue;
    runs.push({ run_id: runId, scenario_id: result.scenario_id, at: runStartedAt(projectRoot, runId) });
  }
  return runs.sort((a, b) => (a.run_id < b.run_id ? 1 : a.run_id > b.run_id ? -1 : 0));
}

// One run, vetted for removal: the listing of every artifact it has, in the
// order they are removed (the result file last, so a removal cut short leaves
// a run the next prune finds again). Every directory is vetted here, before
// anything is deleted, so a link anywhere throws and the run is refused whole.
function runListings(projectRoot, { run_id: runId, scenario_id: scenarioId }) {
  const trees = [
    workspaceTree(projectRoot, runScreenshotDir(projectRoot, scenarioId, runId)),
    // Its own files only: screenshots/<run_id>/ is also screenshots/<scenario_id>/
    // when a run id equals a scenario id, and that one's subdirectories are
    // runs; the directory is then not listed, so it stays.
    workspaceTree(projectRoot, failureShotDir(projectRoot, runId), { recursive: false }),
    workspaceTree(projectRoot, resultArtifactsDir(projectRoot, runId)),
  ];
  return [...trees, { files: [resultFile(projectRoot, runId)], dirs: [] }]
    .filter((tree) => tree && tree.files.length + tree.dirs.length > 0);
}

// What a listing removed, for the report: a directory that went stands for
// everything that was in it, so a path inside a removed directory is left out.
function reportedPaths(projectRoot, removed) {
  const gone = new Set(removed);
  return removed.filter((p) => !gone.has(path.dirname(p))).map((p) => path.relative(projectRoot, p));
}

// Keep the `keep` newest finalized runs of each scenario (only `scenarioId`'s
// when given); remove the rest, or with `dryRun` only report them. `except` is
// a run id never removed (the run being finalized). It is ranked with its
// scenario's other runs by its own start time: newest, it holds one of the
// kept slots; older than the `keep` newest, it stays beside them (keep + 1
// left), so re-finalizing an old run never removes a newer one. An `except`
// that is not among the candidates holds no slot. Returns
//   { removed: [{ run_id, scenario_id, paths }], refused: [{ run_id, scenario_id, message, hint }], kept }
// where `paths` are relative to the project root and `kept` counts the
// candidate runs left in place (refused ones included).
function pruneResults(projectRoot, { keep, except = null, scenarioId = null, dryRun = false }) {
  const groups = new Map();
  let candidates = 0;
  for (const run of finalizedRuns(projectRoot)) {
    if (scenarioId !== null && run.scenario_id !== scenarioId) continue;
    candidates += 1;
    if (!groups.has(run.scenario_id)) groups.set(run.scenario_id, []);
    groups.get(run.scenario_id).push(run);
  }

  const removed = [];
  const refused = [];
  for (const runs of groups.values()) {
    for (const run of selectStale(runs, { keep }).filter((r) => r.run_id !== except)) {
      const id = { run_id: run.run_id, scenario_id: run.scenario_id };
      try {
        const listings = runListings(projectRoot, run);
        const paths = listings.flatMap((tree) => reportedPaths(
          projectRoot,
          dryRun ? [...tree.files, ...tree.dirs] : removeWorkspaceTree(projectRoot, tree)
        ));
        removed.push({ ...id, paths });
      } catch (err) {
        refused.push({ ...id, message: err.message, hint: err.hint || null });
      }
    }
  }
  return { removed, refused, kept: candidates - removed.length };
}

// The prune `glight run` and `glight result finalize` run after writing a
// result, when `retention.runs_per_scenario` is set; nothing when it is not.
// Best-effort: never throws. A refusal, or anything else that stopped it,
// comes back as a hint for the envelope; null when there is nothing to say.
function autoPruneResults(projectRoot, { except, config }) {
  const keep = retentionKeep(config);
  if (keep === null) return null;
  try {
    const { refused } = pruneResults(projectRoot, { keep, except });
    if (refused.length === 0) return null;
    return `results retention skipped ${refused.length} run(s): ${refused.map((r) => `${r.run_id} (${r.message})`).join('; ')}`;
  } catch (err) {
    return `results retention skipped: ${err.message}`;
  }
}

module.exports = { pruneResults, autoPruneResults, retentionKeep };
