'use strict';

// How the real-device E2E creates its scratch workspace (#576, PRD #571).
//
// `setup` (the default) runs `glight setup`, as every leg did before 3.2.
// `init` runs `glight init --agent claude` and nothing else, to prove that
// init alone creates the `.glight/` workspace the scenario verbs need. The
// agent is explicit because a CI runner has no host for init to detect.
//
// `glight init` answers ok and exits 0 even when it refuses to create the
// workspace: the refusal is in `data.workspace` (`{ ok:false, kind, message,
// hint }`). So the init path reads that object and throws unless it reports
// `ok: true` with the workspace's config.json among the paths it created —
// the marker every workspace verb looks for. The expected path is the
// caller's, built with the install's own config-path helper, never restated
// here.

const BOOTSTRAPS = ['setup', 'init'];
const DEFAULT_BOOTSTRAP = 'setup';
const INIT_AGENT = 'claude';

function e2eBootstrap(env) {
  const raw = env && typeof env.E2E_BOOTSTRAP === 'string' ? env.E2E_BOOTSTRAP.trim() : '';
  const bootstrap = raw || DEFAULT_BOOTSTRAP;
  if (!BOOTSTRAPS.includes(bootstrap)) {
    throw new Error(`E2E_BOOTSTRAP=${raw} is not a bootstrap the harness knows (valid: ${BOOTSTRAPS.join(', ')}).`);
  }
  return bootstrap;
}

// Create the workspace with `run` (createGlight's run, cwd = the scratch
// project). `configFile` is the absolute path of the workspace's config.json
// as init reports it (real path).
async function bootstrapWorkspace(run, bootstrap, { configFile } = {}) {
  if (bootstrap === 'setup') {
    await run(['setup']);
    return;
  }
  if (bootstrap !== 'init') {
    throw new Error(`unknown bootstrap "${bootstrap}" (valid: ${BOOTSTRAPS.join(', ')}).`);
  }
  if (typeof configFile !== 'string' || !configFile) {
    throw new Error('bootstrapWorkspace(init) needs the expected configFile path.');
  }

  const data = await run(['init', '--agent', INIT_AGENT]);
  const workspace = data && data.workspace;
  if (!workspace || typeof workspace !== 'object') {
    throw new Error('glight init answered with no data.workspace; the install under test predates init creating the workspace (#572).');
  }
  if (workspace.ok !== true) {
    const why = workspace.kind ? `${workspace.kind}: ${workspace.message}` : String(workspace.message || 'no reason given');
    const hint = workspace.hint ? ` (hint: ${workspace.hint})` : '';
    throw new Error(`glight init did not create the workspace: ${why}${hint}`);
  }
  const created = Array.isArray(workspace.created) ? workspace.created : [];
  if (!created.includes(configFile)) {
    throw new Error(
      `glight init did not create ${configFile} (created: ${created.length ? created.join(', ') : 'nothing'}).`
    );
  }
}

module.exports = { BOOTSTRAPS, DEFAULT_BOOTSTRAP, INIT_AGENT, e2eBootstrap, bootstrapWorkspace };
