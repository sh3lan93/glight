'use strict';

// Config keys an earlier release wrote that this one no longer reads (#552).
// Pure: given a parsed config, it returns the stale keys it holds, each as
// `{ id, key, fix }`. No I/O; `glight doctor` turns each entry into a warning
// (src/init/doctor.js), and a config that still has one keeps working: the
// key is ignored at runtime.
//
// A key here is top-level and is stale whatever its value. Unknown keys the
// user added are not stale: only the keys listed below are.

const { CLI_NAME } = require('../brand');

const STALE_KEYS = [
  // 3.0 removed platform-aware mode, so a workspace has no mode (PRD #546).
  { id: 'mode', key: 'mode' },
];

function staleConfigKeys(cfg) {
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) return [];
  return STALE_KEYS.filter(({ key }) => Object.hasOwn(cfg, key)).map(({ id, key }) => ({
    id,
    key,
    fix: `\`${CLI_NAME} config unset ${key}\``,
  }));
}

module.exports = { staleConfigKeys };
