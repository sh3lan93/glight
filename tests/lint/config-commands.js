'use strict';

// The one reader of `glight config get|set|unset <key>` commands in guide
// prose, shared by the guards that hold a guide section to the config keys it
// touches (guide-app-id-first, #573; guide-save-learned, #575). Two private
// copies of this regex had already drifted apart on `unset`.

const CONFIG_CMD = /glight config (get|set|unset) ([\w.]+)/g;

/** Every config command in `text`, in order, as `{ verb, key }`. */
function configCommands(text) {
  return [...text.matchAll(CONFIG_CMD)].map((m) => ({ verb: m[1], key: m[2] }));
}

/** The distinct keys `text` reads with `config get` before its first `config set`. */
function keysReadBeforeFirstSet(text) {
  const firstSet = text.indexOf('glight config set');
  const before = firstSet === -1 ? text : text.slice(0, firstSet);
  return [...new Set(configCommands(before).filter((c) => c.verb === 'get').map((c) => c.key))];
}

module.exports = { configCommands, keysReadBeforeFirstSet };
