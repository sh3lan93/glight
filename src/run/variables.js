'use strict';

// `${name}` substitution: how a scenario's step `value` / `target` and its
// assertions' string fields read a variable captured earlier in the run
// (capture_value). The syntax is `${name}` with a declared variable's name
// (`^[a-z][a-z0-9_]*$`); it is deliberately not `{{name}}`, which the guide
// placeholder guard owns. There is no escape: a literal `${name}` in a field
// cannot be expressed, and a name that has no value is an error rather than
// being left in the text, so a scenario can never pass by typing a template.
//
// `${env.NAME}` (#535) reads the environment `source.env` instead (the
// runner's, process.env unless a test injects one). Unset or empty is an
// error like an uncaptured `${name}`: a CI secret a fork PR cannot read
// expands to "". Every value it resolves to is added to `source.secrets`, the
// run's secret set, which src/run/secrets.js masks wherever the run writes.
// Both references are replaced in one pass, so a resolved value is never read
// again as a reference.

const { ownValue } = require('../util/own-key');
const { scopedName } = require('../scenario/references');
// The syntax and which fields read it are the scenario layer's, so validate
// checks exactly what is substituted here (#448).
const {
  VARIABLE_REFERENCE, ENV_REFERENCE, stepReferenceFields, assertionReferenceFields,
} = require('../scenario/variables');

// Either reference: group 1 a variable's name, group 2 an environment name.
const REFERENCE = new RegExp(`${VARIABLE_REFERENCE.source}|${ENV_REFERENCE.source}`, 'g');

// A reference to a variable nothing has captured. Fatal: retrying cannot
// capture it, so the step fails at once.
class UndefinedVariableError extends Error {
  constructor(name) {
    super(`variable "${name}" has no value: capture it with a capture_value step before using \${${name}}`);
    this.name = 'UndefinedVariableError';
    this.fatal = true;
    this.variable = name;
  }
}

// A reference to an environment variable that is unset or empty. Fatal like
// UndefinedVariableError. The message names the variable, never a value.
class UndefinedEnvError extends Error {
  constructor(name) {
    super(`environment variable "${name}" is unset or empty: export it before glight run reads \${env.${name}}`);
    this.name = 'UndefinedEnvError';
    this.fatal = true;
    this.variable = name;
  }
}

// `source` is `{ env, secrets }`: the environment `${env.NAME}` reads (none
// when left out) and the run's secret set, which each value read is added to.
// A run's ctx is one: it carries both.
function substitute(text, variables = {}, source = {}) {
  const { env = {}, secrets } = source;
  return text.replace(REFERENCE, (_match, name, envName) => {
    if (envName !== undefined) {
      const value = ownValue(env, envName);
      if (typeof value !== 'string' || value === '') throw new UndefinedEnvError(envName);
      if (secrets) secrets.add(value);
      return value;
    }
    const value = ownValue(variables, name);
    if (value === undefined || value === null) throw new UndefinedVariableError(name);
    return String(value);
  });
}

// A copy of `object` with each of its fields in `keys` (string-valued, by
// the scenario layer's definition) substituted.
function substituteFields(object, variables, keys, source) {
  const out = { ...object };
  for (const key of keys) out[key] = substitute(out[key], variables, source);
  return out;
}

// A step's fields that read variables: what it types and what it targets.
const substituteStep = (step, variables, source) => substituteFields(step, variables, stepReferenceFields(step), source);

// An assertion's string fields, except the ones that name rather than say.
const substituteAssertion = (assertion, variables, source) => substituteFields(
  assertion, variables, assertionReferenceFields(assertion), source
);

// Give variable `name` of ctx's scope `value`: the value later steps read,
// and the capture the result records under the name qualified by the scope
// (`<call id>.<name>` inside a call, #448). The one write of a variable:
// capture_value (src/run/actions/capture.js) and a call's returned outputs
// (src/run/tree.js returnOutputs, #449) both make it here.
function setVariable(ctx, name, value) {
  ctx.variables[name] = value;
  ctx.store.captureVariable(scopedName(ctx.scope, name), value);
}

module.exports = {
  substitute, substituteStep, substituteAssertion, setVariable, UndefinedVariableError, UndefinedEnvError,
};
