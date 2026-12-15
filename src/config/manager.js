'use strict';

// Workspace config manager for the `glight` CLI.
//
// Reads/writes .glight/config.json under a project root.
// A `mode` an older config still carries is ignored: 3.0 has no workspace
// mode (#552), and `glight doctor` reports the key (src/config/stale-keys.js).

const path = require('path');
const { normalizeConfig } = require('./coerce');
const { getPath, setPath, deletePath } = require('./dotted-path');
const { workspaceDir } = require('../workspace/layout');
const { readWorkspaceFile } = require('../workspace/safe-fs');
const { atomicWorkspaceWrite } = require('../util/atomic');

function configPath(projectRoot) {
  return path.join(workspaceDir(projectRoot), 'config.json');
}

// Parsed config object, or null when the file is absent. Values written before
// the config schema existed are healed on the way out (a comma-joined list key
// becomes a real array) — see #136. Since set() is load-mutate-write, the next
// write persists the healed shape. Read through safe-fs (#345): a config.json
// that is a symlink (or sits under one) throws UnsafePathError, never follows.
function load(projectRoot) {
  const raw = readWorkspaceFile(projectRoot, configPath(projectRoot));
  if (raw == null) return null;
  return normalizeConfig(JSON.parse(raw));
}

// Throws what load() throws, and returns nothing: UnsafePathError for a
// config.json that is a symlink or sits under one (#345, #347), SyntaxError for
// one that is not JSON. For a caller that must refuse such a config without
// using its values (setup on an existing workspace, src/setup/scaffold.js). An
// absent config passes.
function assertReadable(projectRoot) {
  load(projectRoot);
}

// Dotted-path lookup. Missing path -> undefined.
function get(projectRoot, key) {
  const cfg = load(projectRoot);
  if (cfg == null) return undefined;
  return getPath(cfg, key);
}

// Load-or-{}, set the dotted path, write back preserving every other field as
// pretty 2-space JSON. Creates .glight/ if needed; the write is
// atomic and goes through safe-fs, so it never lands outside the workspace.
function set(projectRoot, key, value) {
  const cfg = load(projectRoot) || {};
  setPath(cfg, key, value);
  atomicWorkspaceWrite(projectRoot, configPath(projectRoot), JSON.stringify(cfg, null, 2) + '\n');
  return cfg;
}

// Remove the dotted path (#426). Returns whether a key was removed. Writes back
// exactly like set() — only when something was removed: an absent key (or no
// config at all) leaves the file, or its absence, untouched.
function unset(projectRoot, key) {
  const cfg = load(projectRoot);
  if (cfg == null) return false;
  if (!deletePath(cfg, key)) return false;
  atomicWorkspaceWrite(projectRoot, configPath(projectRoot), JSON.stringify(cfg, null, 2) + '\n');
  return true;
}

module.exports = { load, assertReadable, get, set, unset, configPath };
