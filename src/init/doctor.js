'use strict';

// `glight doctor`: a report, not a gate — the CLI always renders it as an ok
// envelope. Two halves:
//
//   - the host integration `glight init` wrote, missing or out of date (#144):
//     `initialised`, `hosts`, `stale`;
//   - what a 1.x install left behind (#489): `checks`, from
//     src/migrate/leftovers.js. A leftover is a `warn`, never a failure.
//     The last check, `stale_config_keys` (#552), warns about config keys
//     this release no longer reads (src/config/stale-keys.js).
//
// It reads and never writes. The inspection is honest: an unexpected fs error
// (EACCES, ...) propagates to the caller's envelope boundary to classify, it
// is never swallowed.

const { HOSTS } = require('./host-plan');
const { initCommands } = require('./stale-notice');
const { pass, warn } = require('./checks');
const { previousLeftoverChecks, canMigrate } = require('../migrate/leftovers');
const manager = require('../config/manager');
const { staleConfigKeys } = require('../config/stale-keys');

const sentence = (text) => (text.endsWith('.') ? text : `${text}.`);

// What to do about the host integration, or null.
function hostHint({ stale, installed, migrateFirst }) {
  if (stale.length) return initCommands(stale).map((c) => `run \`${c}\``).join('; ');
  if (installed.length === 0 && !migrateFirst) {
    return `no host integration found — run \`glight init --agent <host>\` (${HOSTS.join(' | ')} | all)`;
  }
  return null;
}

// The workspace config's stale keys as one check. No config is nothing to
// check. A config.json that is not JSON is left to the verbs that read it:
// doctor did not read the config before #552, and still never fails on it.
function staleConfigCheck(projectRoot) {
  const name = 'stale_config_keys';
  let cfg;
  try {
    cfg = manager.load(projectRoot);
  } catch (err) {
    if (!(err instanceof SyntaxError)) throw err;
    return pass(name, 'config.json is not valid JSON; stale keys not checked');
  }
  const stale = staleConfigKeys(cfg);
  if (stale.length === 0) return pass(name, 'no config key this version no longer reads');
  return warn(
    name,
    `config.json has key(s) this version no longer reads and ignores: ${stale.map((s) => s.key).join(', ')}`,
    stale.map((s) => s.key),
    `run ${stale.map((s) => s.fix).join(' and ')}`
  );
}

// Returns { data, hint } for the `glight doctor` envelope. `workspace` is the
// discovery result for where the user stands, when the caller has one: in a
// 1.x project discovery adopts no root, so the project inspected is the
// directory that holds the 1.x workspace, not wherever the user stands.
function doctorReport({ projectRoot, inspect, env = process.env, workspace = null, fs, getuid }) {
  const previousWorkspace = Boolean(workspace) && workspace.kind === 'previous';
  const root = previousWorkspace ? workspace.dir : projectRoot;

  const installed = inspect(root).filter((h) => h.installed);
  const stale = installed.filter((h) => h.stale).map((h) => h.agent);
  const checks = [...previousLeftoverChecks(root, { env, workspace, fs, getuid }), staleConfigCheck(root)];
  const data = {
    initialised: installed.length > 0,
    hosts: installed.map(({ agent, stale: s, files, mcp }) => ({ agent, stale: s, files, mcp })),
    stale,
    checks,
  };

  // In a 1.x project, and wherever `glight migrate` will replace 1.x host
  // files, migrate is the first step and it writes the host files itself:
  // sending the user to init as well would be the wrong order.
  const hostLeftovers = checks.some((c) => c.name === 'previous_host_files' && c.status === 'warn');
  const migrateFirst = previousWorkspace || (hostLeftovers && canMigrate(workspace));
  const host = hostHint({ stale, installed, migrateFirst });
  const leftovers = checks.filter((c) => c.status === 'warn').map((c) => `${c.message}: ${c.fix}`);
  // With no leftover the hint is the host one, word for word as before #489.
  if (leftovers.length === 0) return { data, hint: host };
  return { data, hint: [host, ...leftovers].filter(Boolean).map(sentence).join(' ') };
}

module.exports = { doctorReport };
