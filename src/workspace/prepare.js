'use strict';

// The one workspace step (#572): `glight setup` and `glight init` both create
// the `.glight/` workspace through it, so the refusal and scaffold rules exist
// once.
//
// `workspace` is the discovery result (`findWorkspaceRoot`) for cwd, and the
// step switches on its kind like every other consumer:
//   - found: still scaffolds in cwd (`projectRoot`). Creating a workspace where
//     the user stands is the point, but a found root ABOVE cwd is shadowed by
//     the new one for every later verb run below it, so `ancestorHint` says so.
//   - previous: a 1.x workspace at or above cwd. Scaffolding would leave an
//     empty new workspace beside (or below) the user's real one, and every
//     later verb would then use the empty one. Refused with the migrate hint.
//     Discovery reports `previous` only when no new workspace sits beside it.
//   - legacy: an older visible-folder workspace at or above cwd. Scaffolding beside or
//     below it would fork the user's state into two directories. Discovery
//     reports `legacy` only when no new workspace sits beside it, so a user
//     mid-recovery gets through.
//   - unsafe: a refused workspace at or above cwd (#346). Scaffolding below it
//     would silently create a nested workspace that hides the refusal, and
//     every later verb run here would use it, the "wrong project" outcome
//     discovery stops to prevent. Refused with the refusal's own message.
//   - none: scaffold, no hint.
// Discovery owns the walk, so the step honours the same answer every other
// verb does: checking only cwd let `glight setup` from a subdirectory scaffold
// a nested workspace under a legacy (or refused) project.
//
// Returns `{ ok: false, failure }`, where `failure` is workspaceFailure's
// `{ envelope, exitKind }` (the same kind, message and hint every verb gives),
// or `{ ok: true, created, upgraded, telemetry, ancestorHint }`. Anything the
// scaffold itself throws (EACCES, a symlink under `.glight/` refused by
// safe-fs) propagates: each caller decides what that means for its verb.

const { scaffold } = require('../setup/scaffold');
const observeTelemetry = require('../observe/telemetry');
const { workspaceFailure } = require('./discover');

function prepareWorkspace({ projectRoot, workspace, env = process.env }) {
  if (!workspace) throw new TypeError('prepareWorkspace requires the discovery result (workspace)');
  let ancestorRoot = null;
  switch (workspace.kind) {
    case 'previous':
    case 'legacy':
    case 'unsafe':
      return { ok: false, failure: workspaceFailure(workspace) };
    case 'found':
      if (workspace.root !== projectRoot) ancestorRoot = workspace.root;
      break;
    case 'none':
      break;
    default:
      throw new Error(`prepareWorkspace: unknown workspace kind "${workspace.kind}"`);
  }
  const r = scaffold(projectRoot);
  // Taken AFTER scaffold, so a fresh workspace reads the `enabled: false` it
  // was just given (`not_configured`) and an existing one reads its own config.
  //
  // #348: this used to be a hard-coded `enabled: false`. On a cloned repo whose
  // committed config opted in, that was wrong: the committed key alone turned
  // telemetry on, so the setup run that reported "off" spooled its own
  // verb.end and the next daemon or `glight telemetry flush` uploaded it. Now it
  // is the decision every verb acts on, and with consent recorded per user a
  // committed opt-in reads `not_consented_locally`.
  const decision = observeTelemetry.decideForProject(projectRoot, env);
  return {
    ok: true,
    created: r.created,
    upgraded: r.upgraded,
    // A NOTICE, not a prompt. glight verbs are invoked by an agent, so there
    // is nobody at the keyboard to answer a question — and an agent answering
    // a consent question on a human's behalf is worse than not asking. It
    // rides in the envelope (structured, in-band) rather than as a stderr
    // banner, so the agent can surface it to the human it belongs to.
    telemetry: { enabled: decision.enabled, reason: decision.reason, notice: observeTelemetry.CONSENT_NOTICE },
    ancestorHint: ancestorRoot
      ? `An existing workspace was found in an ancestor directory (${ancestorRoot}). This new workspace in ${projectRoot} shadows it for every glight verb run from here or below; remove it if you meant to use the ancestor's.`
      : null,
  };
}

module.exports = { prepareWorkspace };
