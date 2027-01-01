'use strict';

// The sentence a failed run's hint carries (#621): `glight run`, `glight suite`
// and `glight result finalize` all say it, from here. It does not say that the
// scenario is what is wrong: the failure may be the app's.

const { CLI_NAME } = require('../brand');

const REPAIR_HINT = `To find why it failed, and repair the scenario if it is out of date, follow \`${CLI_NAME} guide repair\`.`;

module.exports = { REPAIR_HINT };
