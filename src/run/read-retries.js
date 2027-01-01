'use strict';

// Who a retried screen read belongs to, in `glight run` (#637). The bridge
// says a read was retried; the step or assertion reading at that moment
// records it. One scope per run, subscribed once to its bridge. A run is
// sequential, so `within` nests as a stack.

const { READ_RETRY_PAUSE_MS } = require('../device/bridge');

// Built from the bridge's pause, so the pause is written once.
const READ_RETRIED_MESSAGE =
  `the screen read failed once (failed to run uiautomator dump: exit status 255) and was read again after ${READ_RETRY_PAUSE_MS / 1000} s`;

// For a ctx that has no scope (a direct caller of runOne or runAssertion).
const NO_READ_RETRIES = Object.freeze({ within: (_collector, fn) => fn() });

// `within(collector, fn)`: while `fn` runs, each retried read that then
// succeeded calls `collector()`; with a null collector it is dropped. A read
// that failed again is the step's own failure, not an adjustment.
function readRetryScope(bridge) {
  let current = null;
  const unsubscribe = bridge && typeof bridge.onReadRetried === 'function'
    ? bridge.onReadRetried(({ recovered }) => {
      if (recovered && current) current();
    })
    : () => {};
  return {
    async within(collector, fn) {
      const previous = current;
      current = collector;
      try {
        return await fn();
      } finally {
        current = previous;
      }
    },
    close: unsubscribe,
  };
}

module.exports = { READ_RETRIED_MESSAGE, NO_READ_RETRIES, readRetryScope };
