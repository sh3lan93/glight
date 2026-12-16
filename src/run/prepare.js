'use strict';

const fs = require('fs');
const path = require('path');

const { fail } = require('../output/envelope');
const { typedFail } = require('../output/typed-fail');
const { isTypedRefusal } = require('../output/typed-refusal');
const { userFile } = require('../workspace/safe-fs');
const { loadScenario, readScenarioById } = require('../scenario/load');
const { idRefusal } = require('../scenario/subscenario-store');
const { isResultRunId } = require('../result/store');
const { resolveRunId } = require('../observe/settings');
const { makeRunId } = require('./run-id');
const { parsePositiveInt } = require('../util/parse-positive-int');
const { REPORTS } = require('../result/reports');
const { ownValue } = require('../util/own-key');

function statOf(p) {
  try {
    return fs.statSync(p);
  } catch {
    return null;
  }
}

// Why a report path (--junit, --html) cannot take the report, or null.
// Checked before the run, so a CI job learns of a typo'd report directory
// before the device work rather than after it (the report writer would
// otherwise create the directory).
function reportStatRefusal(flag, reportPath) {
  const target = statOf(reportPath);
  if (target && target.isDirectory()) return `${flag} names a directory: ${reportPath}`;
  const dir = path.dirname(reportPath);
  const parent = statOf(dir);
  if (!parent) return `${flag} directory does not exist: ${dir}`;
  if (!parent.isDirectory()) return `${flag} directory is not a directory: ${dir}`;
  return null;
}

// The rules for a report path in the project, before the run: the workspace
// ones in .glight/ (#347), the path-scope ones anywhere else in the
// project (#362). The stat checks above follow links, so a report directory
// planted as a link would pass them and be refused only by the write, after
// the device work. userFile's preflight walks the report's directory as the
// writer will, check-only (a no-op outside the project), so the refusal, with
// its own kind, message and hint, lands first. Directories only: a link at the
// report file itself is not refused, because the atomic writer replaces it (as
// `result export --out` does). Returns the failure, or null.
function reportScopeRefusal(projectRoot, reportPath) {
  try {
    userFile(projectRoot, reportPath).preflight();
    return null;
  } catch (err) {
    if (isTypedRefusal(err)) return { failure: typedFail(err) };
    throw err;
  }
}

// One report flag's value (`--junit`, `--html`): `{ path }`, the path
// resolved against `cwd` (null when the flag was not given), or
// `{ failure }` when the path cannot take the report.
function checkedReportPath({ flag, value, projectRoot, cwd, verb }) {
  if (value === undefined || value === null) return { path: null };
  const resolved = path.resolve(cwd, String(value));
  const refusal = reportStatRefusal(flag, resolved);
  if (refusal) {
    return refuse(
      'invalid_input',
      refusal,
      `Pass ${flag} a file path whose directory already exists; glight ${verb} writes the report there after the run.`
    );
  }
  return reportScopeRefusal(projectRoot, resolved) || { path: resolved };
}

// The values `glight run --judge` accepts. Private: src/result/flags.js
// exports a different JUDGES, the ones `result add-assertion` takes.
const RUN_JUDGES = Object.freeze(['none']);

// A refusal: the envelope and the exit kind it maps to.
const refuse = (kind, message, hint) => ({ failure: { envelope: fail(kind, message, hint), exitKind: kind } });

// The options `glight run` and `glight suite` (#438) decide before they touch a
// device, in this order: --judge, --timeout-ms, then each report flag (--junit,
// --html). Returns `{ timeoutMs, junitPath, htmlPath }` — `timeoutMs` and each
// report's path (under its `option`, resolved against `cwd`) null when not
// given — or `{ failure: { envelope, exitKind } }`. The report flags' raw
// values come in as `reports`, keyed by each report's `format` (`junit`,
// `html`; see src/result/reports.js and src/run/report-options.js). `verb`
// names the command a refusal's hint speaks of.
function prepareRunOptions(input) {
  const {
    projectRoot, timeoutMs: timeoutFlag, judge = 'none', reports = {}, cwd = process.cwd(), verb = 'run',
  } = input;
  // --judge names who decides the assertions only an agent can judge. Only
  // `none` exists: the runner has no judge (R2, see src/run/assertions.js),
  // so such an assertion is left needs_agent and the run ends incomplete.
  // Validated, not returned: there is nothing yet for it to select.
  if (!RUN_JUDGES.includes(judge)) {
    return refuse(
      'invalid_input',
      `unknown --judge "${judge}"`,
      `Accepted: ${RUN_JUDGES.join(', ')}. With none, an assertion only an agent can judge is left needs_agent for an agent to decide.`
    );
  }

  // The --timeout-ms flag, when given, must be a positive integer (a plain
  // decimal string, or a number).
  let timeoutMs = null;
  if (timeoutFlag !== undefined && timeoutFlag !== null) {
    timeoutMs = parsePositiveInt(timeoutFlag);
    if (timeoutMs === null) {
      return refuse(
        'invalid_input',
        `invalid --timeout-ms "${timeoutFlag}"`,
        'Pass --timeout-ms a positive integer number of milliseconds; it caps how long any one step waits.'
      );
    }
  }

  const reportPaths = {};
  for (const { format, flag: reportFlag, option } of REPORTS) {
    const checked = checkedReportPath({ flag: reportFlag, value: ownValue(reports, format), projectRoot, cwd, verb });
    if (checked.failure) return checked;
    reportPaths[option] = checked.path;
  }
  return { timeoutMs, ...reportPaths };
}

// Whether the scenario argument is an id (#586): it passes the id check
// (subscenario-store's idRefusal: one snake_case path segment) AND nothing
// exists at it relative to `cwd`. lstat, not stat, so a dangling link counts
// as something there: it is read as a path and the loader refuses it. A file
// named like an id therefore always wins over the workspace's scenarios/, and
// an argument the id check refuses is never looked up there.
function isScenarioId(arg, cwd) {
  if (idRefusal(arg) !== null) return false;
  try {
    fs.lstatSync(path.resolve(cwd, arg));
    return false;
  } catch (err) {
    if (err.code === 'ENOENT') return true;
    throw err;
  }
}

// One scenario, loaded strict (a blocking replayability finding refuses):
// `{ scenario, file, sha256 }` — `file` the absolute path actually read,
// `sha256` loadScenario's hash of it, both for the run's executor — or
// `{ failure }`. `scenario` is the argument as given: a scenario id
// (isScenarioId) is read from the workspace's scenarios/ (readScenarioById),
// anything else is a path resolved against `cwd`. What `glight run` loads for
// its one scenario and `glight suite` for each selected one (suite passes
// absolute paths, which are never ids). `validators` is loadScenario's
// `{ scenario, subscenario }` pair.
function prepareScenario({ validators, projectRoot, scenario, cwd = process.cwd() }) {
  const arg = String(scenario);
  const byId = isScenarioId(arg, cwd);
  const file = byId ? null : path.resolve(cwd, arg);
  const loaded = byId
    ? readScenarioById(validators, projectRoot, arg, { strict: true })
    : loadScenario(validators, file, { strict: true, projectRoot });
  if (loaded.failure) return { failure: loaded.failure };
  return { scenario: loaded.scenario, file: byId ? loaded.file : file, sha256: loaded.sha256 };
}

// Everything `glight run` decides before it touches a device, in this order:
// the options (prepareRunOptions), the scenario (prepareScenario: `scenario`
// is the argument as given, a path or an id, resolved against `cwd`), then the
// run id (the --run-id flag, else GLIGHT_RUN_ID, else minted from `now()`),
// which must name a result file. Returns `{ scenario, runId, file, sha256,
// timeoutMs, junitPath, htmlPath }` or `{ failure: { envelope, exitKind } }`.
function prepareRun(input) {
  const {
    validators, projectRoot, scenario, cwd = process.cwd(), runId: flag, env = process.env, now = () => new Date(),
  } = input;
  const options = prepareRunOptions(input);
  if (options.failure) return options;

  const loaded = prepareScenario({ validators, projectRoot, scenario, cwd });
  if (loaded.failure) return loaded;

  const runId = flag || resolveRunId(env) || makeRunId(now());
  if (!isResultRunId(runId)) {
    return refuse(
      'invalid_input',
      `invalid run id "${runId}"`,
      'Pass --run-id run_YYYYMMDD_HHMMSS (or omit it to mint one); a run id names a result file and cannot contain a path separator.'
    );
  }

  return { ...loaded, runId, ...options };
}

module.exports = { prepareRun, prepareRunOptions, prepareScenario };
