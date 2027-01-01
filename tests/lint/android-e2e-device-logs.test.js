'use strict';

// tests/lint/android-e2e-device-logs.test.js
//
// #637: the Android E2E job keeps what would name the cause of a failed element
// read ("uiautomator dump: exit status 255"): the mobilecli daemon's verbose
// log, logcat and the host adb server log. The job must keep them (S17), hold
// no secret and dump no environment (S18), and answer with the E2E's own exit
// status whether or not a capture worked (S19). Logcat starts only after the
// app is installed, and a failed install is tried once more after the device
// is back, because on one run the emulator dropped adb's connection right
// after boot, at the install. That the files are really in the artifact only a
// CI run shows.
//
// Each rule is a function over a parsed workflow that returns its problems, and
// each is run against a broken copy too, so none can pass without looking.

const { loadWorkflow, executedScripts, stepsUsing, matrixLegs, isAlways } = require('./workflow-guard');

const WORKFLOW = '.github/workflows/sample-app-e2e-android.yml';
const EMULATOR = 'reactivecircus/android-emulator-runner';

const HARNESS = 'node sample-app/scripts/run-e2e.mjs';
const LOGS = '$E2E_ARTIFACTS_DIR/device-logs';
const MKDIR = `mkdir -p "${LOGS}" "$MOBILECLI_HOME"`;
const LOGCAT = `adb logcat -v threadtime > "${LOGS}/logcat.txt"`;
const DAEMON = 'daemon start --verbose';
const DAEMON_COPY = `cp "$MOBILECLI_HOME/daemon.log" "${LOGS}/mobilecli-daemon.log"`;
const ADB_COPY = `cp "/tmp/adb.$(id -u).log" "${LOGS}/adb-server.log"`;
const APK = 'sample-app/build/app/outputs/flutter-apk/app-debug.apk';
const INSTALL = `adb install ${APK}`;
// The one install line: the install, once more after a bounded wait for the
// device and a pause, and when that fails too, the adb log kept and the job
// failed.
const INSTALL_LINE = new RegExp(
  `^${esc(INSTALL)} \\|\\| \\{ timeout (\\d+) adb wait-for-device && sleep (\\d+) && ${esc(INSTALL)}; \\} ` +
    `\\|\\| \\{ ${esc(ADB_COPY)} 2>/dev/null; exit 1; \\}$`,
);

function esc(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function emulatorJob(wf) {
  const job = Object.values(wf.jobs).find((j) => stepsUsing({ jobs: { j } }, EMULATOR).length);
  if (!job) throw new Error(`no job uses ${EMULATOR}`);
  return job;
}

const emulatorStep = (wf) => stepsUsing(wf, EMULATOR)[0];

// The action runs each of these as its own `sh -c` and skips comments.
const scriptLines = (wf) =>
  emulatorStep(wf)
    .with.script.split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));

// S17: the three logs are captured inside the emulator script and uploaded.
function captureProblems(wf) {
  const problems = [];
  const step = emulatorStep(wf);
  const env = step.env || {};
  const lines = scriptLines(wf);
  const e2e = lines.findIndex((l) => l.includes(HARNESS));
  if (e2e < 0) return [`no script line runs ${HARNESS}`];
  const before = (what, test) => {
    const i = lines.findIndex(test);
    if (i < 0 || i >= e2e) problems.push(`no ${what} line before the E2E`);
    return lines[i];
  };

  before('mkdir', (l) => l.startsWith(MKDIR));
  const install = lines.findIndex((l) => l.startsWith(INSTALL));
  const logcat = lines.findIndex((l) => l.includes(LOGCAT) && /(^|[^&])&$/.test(l));
  if (install < 0 || install >= e2e) problems.push('no install line before the E2E');
  if (logcat < 0 || logcat >= e2e) problems.push('no logcat line before the E2E');
  else if (install >= 0 && logcat < install) problems.push('logcat starts before the app is installed');
  if (install >= 0) problems.push(...installProblems(lines[install]));

  const daemon = before('verbose daemon', (l) => l.includes(DAEMON));
  if (daemon) {
    if (!daemon.startsWith('if [ "$E2E_ENGINE" = mobilecli ]; then ')) {
      problems.push('the verbose daemon is not gated to the mobilecli leg');
    }
    if (!daemon.includes('find "$RUNNER_TEMP/glight-prefix" -type f -name mobilecli-linux-amd64')) {
      problems.push("the daemon is not the installed glight's own mobilecli");
    }
    if (!daemon.includes('>> "$MOBILECLI_HOME/daemon.log" 2>&1')) {
      problems.push('the daemon does not write to daemon.log');
    }
  }

  if (!lines[e2e].startsWith(`${HARNESS};`)) problems.push('the E2E line runs something before the harness');
  const afterHarness = lines[e2e].slice(lines[e2e].indexOf(HARNESS));
  if (!afterHarness.includes(DAEMON_COPY)) problems.push('daemon.log is not copied after the E2E');
  if (!afterHarness.includes(ADB_COPY)) problems.push('the adb server log is not copied after the E2E');

  if (env.E2E_ENGINE !== '${{ matrix.engine }}') problems.push('E2E_ENGINE is not the matrix engine');
  if (!matrixLegs(emulatorJob(wf), 'android').some((leg) => leg.engine === 'mobilecli')) {
    problems.push('no mobilecli leg');
  }
  if (!env.MOBILECLI_HOME) problems.push('MOBILECLI_HOME is not set');
  else if (env.MOBILECLI_HOME.startsWith(env.E2E_ARTIFACTS_DIR)) {
    problems.push('MOBILECLI_HOME is inside the artifact directory, and a socket cannot be uploaded');
  }

  const uploaded = stepsUsing(wf, 'actions/upload-artifact').some(
    (s) => isAlways(s.if) && s.with.path === env.E2E_ARTIFACTS_DIR,
  );
  if (!uploaded) problems.push('no always() upload of E2E_ARTIFACTS_DIR');
  return problems;
}

// The install is tried at most twice, the second time only after the device
// is listed again within a time limit and a short pause; both failing keeps
// the adb log and fails the job.
function installProblems(line) {
  const m = INSTALL_LINE.exec(line);
  if (!m) return [`the install line is not the install, a bounded retry, and a failure that keeps the adb log: ${line}`];
  const problems = [];
  const [, waitS, pauseS] = m.map(Number);
  if (!(waitS > 0 && waitS <= 120)) problems.push(`the wait for the device is not bounded to 1-120 s: ${waitS}`);
  if (!(pauseS > 0 && pauseS <= 30)) problems.push(`the pause before the second install is not 1-30 s: ${pauseS}`);
  return problems;
}

const SECRET = /\bsecrets\b|github\.token|GITHUB_TOKEN|ACTIONS_RUNTIME_TOKEN/;
const ENV_DUMP = [
  /(^|[;&|(]|\bthen|\bdo)\s*(env|printenv|set)\s*($|[;&|>)])/m,
  /\bprintenv\b/,
  /\b(set|sh|bash)\s+-[a-wyz]*x/,
  /\bset\s+-o\s+xtrace\b/,
  /\b(export|declare)\s+-[px]\b/,
];

// S18: nothing secret reaches the job, and no command prints the environment.
function secretProblems(wf) {
  const problems = [];
  const job = emulatorJob(wf);
  if (SECRET.test(JSON.stringify([wf.env || {}, job]))) problems.push('the job names a secret or a token');
  for (const script of executedScripts(job.steps)) {
    if (ENV_DUMP.some((re) => re.test(script))) problems.push(`a script dumps the environment: ${script}`);
  }
  return problems;
}

// S19: a capture cannot fail the job, and the step's status is the harness's.
function outcomeProblems(wf) {
  const problems = [];
  const lines = scriptLines(wf);
  const last = lines[lines.length - 1];
  for (const line of lines.slice(0, -1)) {
    // The install is the one line before the E2E that must fail the job.
    if (line.startsWith(INSTALL)) {
      if (!line.endsWith('exit 1; }')) problems.push(`a failed install does not fail the job: ${line}`);
      continue;
    }
    if (!/\|\| true$|(^|[^&])&$/.test(line)) problems.push(`a capture line can fail the job: ${line}`);
  }
  if (!last.includes(`${HARNESS}; status=$?; `)) {
    problems.push('the last line does not keep the harness status right after it ran');
    return problems;
  }
  if (!last.endsWith('; exit $status')) problems.push('the last line does not exit with the harness status');
  const between = last.slice(last.indexOf('status=$?; ') + 'status=$?; '.length).split('; ').slice(0, -1);
  for (const command of between) {
    if (!command.endsWith('|| true')) problems.push(`a copy can fail: ${command}`);
  }
  return problems;
}

describe('Android E2E device logs (#637)', () => {
  const workflow = loadWorkflow(WORKFLOW);

  const broken = (mutate) => {
    const wf = structuredClone(workflow);
    mutate(wf);
    return wf;
  };
  const rewrite = (from, to) =>
    broken((wf) => {
      const step = emulatorStep(wf);
      if (from instanceof RegExp) expect(step.with.script).toMatch(from);
      else expect(step.with.script).toContain(from);
      step.with.script = step.with.script.replace(from, to);
    });
  const dropLine = (containing) =>
    broken((wf) => {
      const step = emulatorStep(wf);
      const lines = step.with.script.split('\n');
      const kept = lines.filter((l) => !l.includes(containing));
      expect(kept.length).toBeLessThan(lines.length);
      step.with.script = kept.join('\n');
    });

  test('S17: the emulator script captures the three logs and the job uploads them', () => {
    expect(captureProblems(workflow)).toEqual([]);
  });

  test.each([
    ['the mkdir line is gone', () => dropLine('mkdir -p')],
    ['the logcat line is gone', () => dropLine('adb logcat')],
    ['logcat runs in the foreground', () => rewrite('< /dev/null &\n', '< /dev/null\n')],
    ['the daemon line is gone', () => dropLine(DAEMON)],
    ['the daemon is not verbose', () => rewrite(DAEMON, 'daemon start')],
    ['the daemon starts on every leg', () => rewrite('"$E2E_ENGINE" = mobilecli', '-n "$E2E_ENGINE"')],
    ['another mobilecli is started', () => rewrite('$RUNNER_TEMP/glight-prefix', '$PWD/node_modules')],
    ['the daemon log goes nowhere', () => rewrite('>> "$MOBILECLI_HOME/daemon.log"', '>> /dev/null')],
    ['the daemon log copy is gone', () => rewrite(DAEMON_COPY, 'true')],
    ['the adb log copy is gone', () => rewrite(`${HARNESS}; status=$?; ${DAEMON_COPY} 2>/dev/null || true; ${ADB_COPY}`, `${HARNESS}; status=$?; ${DAEMON_COPY} 2>/dev/null || true; true`)],
    ['logcat starts before the install', () => broken((wf) => {
      const step = emulatorStep(wf);
      const lines = step.with.script.split('\n');
      const i = lines.findIndex((l) => l.includes('adb logcat'));
      const [logcat] = lines.splice(i, 1);
      lines.splice(lines.findIndex((l) => l.includes(INSTALL)), 0, logcat);
      step.with.script = lines.join('\n');
    })],
    ['the install is gone', () => dropLine(INSTALL)],
    ['the install is not retried', () => rewrite(/ \|\| \{ timeout 60 .*?; \} (?=\|\|)/, ' ')],
    ['the wait for the device is unbounded', () => rewrite('timeout 60 adb wait-for-device', 'adb wait-for-device')],
    ['the wait for the device is too long', () => rewrite('timeout 60 ', 'timeout 900 ')],
    ['there is no pause before the second install', () => rewrite(' && sleep 5', '')],
    ['the second try does not install', () => rewrite(`&& sleep 5 && ${INSTALL};`, '&& sleep 5;')],
    ['a failed install keeps no adb log', () => rewrite(`{ ${ADB_COPY} 2>/dev/null; exit 1; }`, '{ exit 1; }')],
    ['the E2E line installs again', () => rewrite(`${HARNESS}; status`, `${INSTALL} && ${HARNESS}; status`)],
    ['MOBILECLI_HOME is unset', () => broken((wf) => delete emulatorStep(wf).env.MOBILECLI_HOME)],
    [
      'MOBILECLI_HOME is uploaded',
      () =>
        broken((wf) => {
          const { env } = emulatorStep(wf);
          env.MOBILECLI_HOME = `${env.E2E_ARTIFACTS_DIR}/home`;
        }),
    ],
    [
      'the upload is skipped on failure',
      () => broken((wf) => delete stepsUsing(wf, 'actions/upload-artifact')[0].if),
    ],
  ])('S17 fails when %s', (_, mutate) => {
    expect(captureProblems(mutate())).not.toEqual([]);
  });

  test('S18: the job names no secret and dumps no environment', () => {
    expect(secretProblems(workflow)).toEqual([]);
  });

  test.each([
    ['a secret in the step env', () => broken((wf) => (emulatorStep(wf).env.X = '${{ secrets.X }}'))],
    ['the token in the job env', () => broken((wf) => (emulatorJob(wf).env = { T: '${{ github.token }}' }))],
    ['a secret in the workflow env', () => broken((wf) => (wf.env = { X: '${{ secrets.X }}' }))],
    ...['printenv', 'env > dump.txt', 'env | sort', 'set', 'set -x', 'set -euxo pipefail', 'export -p'].map(
      (command) => [
        `a script runs ${command}`,
        () => broken((wf) => (emulatorStep(wf).with.script += `${command}\n`)),
      ],
    ),
    [
      'a run step dumps the environment',
      () => broken((wf) => emulatorJob(wf).steps.push({ run: 'echo a; env' })),
    ],
  ])('S18 fails on %s', (_, mutate) => {
    expect(secretProblems(mutate())).not.toEqual([]);
  });

  test("S19: captures cannot fail the job and the step exits with the harness's status", () => {
    expect(outcomeProblems(workflow)).toEqual([]);
  });

  test.each([
    ['the mkdir can fail', () => rewrite('"$MOBILECLI_HOME" || true', '"$MOBILECLI_HOME"')],
    ['logcat runs in the foreground', () => rewrite('< /dev/null &\n', '< /dev/null\n')],
    ['the daemon line can fail', () => rewrite('& fi || true', '& fi')],
    ['the status is not kept', () => rewrite('status=$?; ', '')],
    ['the status is not returned', () => rewrite('; exit $status', '')],
    ['the daemon log copy can fail', () => rewrite('mobilecli-daemon.log" 2>/dev/null || true', 'mobilecli-daemon.log"')],
    ['the adb log copy can fail', () => rewrite('adb-server.log" 2>/dev/null || true', 'adb-server.log"')],
    ['a line follows the E2E', () => rewrite('exit $status', 'exit $status\necho done || true')],
    ['a failed install is swallowed', () => rewrite('exit 1; }', 'true; }')],
  ])('S19 fails when %s', (_, mutate) => {
    expect(outcomeProblems(mutate())).not.toEqual([]);
  });
});
