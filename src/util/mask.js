'use strict';

// What a masked secret is written as (#535), the same text GitHub Actions
// uses. A leaf module, so both the run's redactor (src/run/secrets.js) and
// the device engine's log filter (src/device/engine-log-filter.js) take it
// from here without the device layer depending on the run layer.
const MASK = '***';

module.exports = { MASK };
