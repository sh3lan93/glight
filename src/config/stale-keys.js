'use strict';

// Config keys an earlier release wrote that this one no longer reads (#552).
// Pure: given a parsed config, it returns the stale keys it holds, each as
// `{ id, key, fix }`. No I/O; `glight doctor` turns each entry into a warning
// (src/init/doctor.js), and a config that still has one keeps working: the
// key is ignored at runtime.
//
// A key here is a dotted path (`knowledge.build_command`), read through own
// properties only by hasPath (src/config/dotted-path.js), and is stale when
// present, whatever its value. Unknown keys the user added are not stale: only
// the keys listed below are. The fix is `config unset <key>`, which takes the
// same dotted path.

const { CLI_NAME } = require('../brand');
const { hasPath } = require('./dotted-path');

const STALE_KEYS = [
  // 3.0 removed platform-aware mode, so a workspace has no mode (PRD #546).
  { id: 'mode', key: 'mode' },
  // Read only by the removed platform-aware guides (#553).
  { id: 'build_command', key: 'build_command' },
  { id: 'automation_extras', key: 'automation_extras' },
  { id: 'platform', key: 'platform' },
  { id: 'knowledge.build_command', key: 'knowledge.build_command' },
  { id: 'knowledge.automation_extras', key: 'knowledge.automation_extras' },
];

function staleConfigKeys(cfg) {
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) return [];
  return STALE_KEYS.filter(({ key }) => hasPath(cfg, key)).map(({ id, key }) => ({
    id,
    key,
    fix: `\`${CLI_NAME} config unset ${key}\``,
  }));
}

module.exports = { staleConfigKeys };
