'use strict';

// What `glight type` types: `text`, or with `--env NAME` the value of that
// environment variable (#535), so an agent can type a secret it never sees and
// record `${env.NAME}` in the scenario. Exactly one of the two. Returns
// { text, envName } or { failure }. A refusal names the variable, never its
// value, and does not echo a name that is not one: it may be a value passed
// by mistake. Whether a value is usable is readEnv's rule, the one
// `${env.NAME}` in a scenario follows.

const { fail } = require('../output/envelope');
const { isEnvName, readEnv } = require('../scenario/variables');

function typeInput(text, opts = {}, env = process.env) {
  const refuse = (message, hint) => ({ failure: { envelope: fail('invalid_input', message, hint), exitKind: 'invalid_input' } });
  const envName = opts.env;
  if (envName === undefined) {
    if (text === undefined) return refuse('glight type needs the text to type, or --env NAME', 'e.g. glight type "hello" or glight type --env APP_PASSWORD');
    return { text: text == null ? '' : String(text), envName: null };
  }
  if (text !== undefined) return refuse('pass the text to type or --env NAME, not both', 'Use --env alone to type the value of an environment variable.');
  if (!isEnvName(envName)) {
    return refuse('--env takes the name of an environment variable', 'A name is letters, digits and _, not starting with a digit, e.g. --env APP_PASSWORD.');
  }
  const value = readEnv(env, envName);
  if (value === undefined) {
    return refuse(`environment variable "${envName}" is unset or empty`, `Export ${envName} in the shell glight runs in, then try again.`);
  }
  return { text: value, envName };
}

module.exports = { typeInput };
