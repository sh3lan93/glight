'use strict';

// Variable names, at the scenario layer: which names a document declares
// (and their types), and where a field reads one through `${name}`. The
// static checks (references.js, subscenario-checks.js), the resolver
// (expand.js) and the runner's substitution (src/run/variables.js) all take
// these from here, so what validate checks and what glight run substitutes
// cannot drift apart (#448).

const { isPlainObject } = require('../util/is-plain-object');
const { ownValue } = require('../util/own-key');

// `${name}` with a declared variable's name (`^[a-z][a-z0-9_]*$`); see
// src/run/variables.js for the substitution rules. The one copy of the
// syntax. Global: use it only through String#replace or matchAll, which do
// not carry `lastIndex` between calls.
const VARIABLE_REFERENCE = /\$\{([a-z][a-z0-9_]*)\}/g;

// The names `text` reads, in order (a name read twice is listed twice).
function variableReferences(text) {
  return [...text.matchAll(VARIABLE_REFERENCE)].map((m) => m[1]);
}

// `${env.NAME}` (#535): a value read from the environment glight run is
// started in, NAME a POSIX environment name (`[A-Za-z_][A-Za-z0-9_]*`). Read
// by the same fields as `${name}`; src/run/variables.js resolves it and
// src/run/secrets.js masks every value it resolves to. The one copy of the
// syntax, global like VARIABLE_REFERENCE. It cannot match a `${name}` (the
// `.`), nor can VARIABLE_REFERENCE match it.
const ENV_NAME = '[A-Za-z_][A-Za-z0-9_]*';
const ENV_REFERENCE = new RegExp(`\\$\\{env\\.(${ENV_NAME})\\}`, 'g');
const WHOLE_ENV_NAME = new RegExp(`^${ENV_NAME}$`);

// Is `name` an environment name `${env.NAME}` can read? `glight type --env`
// takes the same names.
function isEnvName(name) {
  return typeof name === 'string' && WHOLE_ENV_NAME.test(name);
}

// The value of environment variable `name` in `env`, when it is usable: an
// own, non-empty string. Undefined when it is unset, empty (a CI secret a
// fork PR cannot read arrives as "") or not a string. The one rule: glight
// run's `${env.NAME}` (src/run/variables.js), `glight type --env`
// (src/device/type-input.js) and validate's `env_missing` all read it here.
function readEnv(env, name) {
  const value = ownValue(env, name);
  return typeof value === 'string' && value !== '' ? value : undefined;
}

// Every text starting `${env.`, up to and including its closing `}` (or to
// the end of the text when there is none): what is checked against
// ENV_REFERENCE. Only `${env.` is claimed: `${ENV.X}` stays literal text.
const ENV_REFERENCE_CANDIDATE = /\$\{env\.[^}]*\}?/g;
const WELL_FORMED_ENV_REFERENCE = new RegExp(`^${ENV_REFERENCE.source}$`);

// The environment names `text` reads, in order (a name read twice is listed
// twice).
function envReferences(text) {
  return [...text.matchAll(ENV_REFERENCE)].map((m) => m[1]);
}

// Each text in `text` that starts `${env.` but is not a well-formed
// `${env.NAME}`, as written, in order.
function malformedEnvReferences(text) {
  return [...text.matchAll(ENV_REFERENCE_CANDIDATE)]
    .map((m) => m[0])
    .filter((candidate) => !WELL_FORMED_ENV_REFERENCE.test(candidate));
}

// A step's fields that read variables: what it types and what it targets.
const STEP_REFERENCE_FIELDS = Object.freeze(['value', 'target']);

// An assertion's string fields that name rather than say: every other string
// field reads variables.
const ASSERTION_NAMING_FIELDS = Object.freeze(['id', 'type', 'after_step', 'description', 'variable_name']);

const isString = (object, key) => typeof object[key] === 'string';

// The fields of a step, and of an assertion, that read variables and hold a
// string: what glight run substitutes (src/run/variables.js) and what the
// reference checks scan (references.js), from this one definition.
const stepReferenceFields = (step) => STEP_REFERENCE_FIELDS.filter((key) => isString(step, key));
const assertionReferenceFields = (assertion) => Object.keys(assertion)
  .filter((key) => isString(assertion, key) && !ASSERTION_NAMING_FIELDS.includes(key));

// The declaration blocks of a subscenario, in the order a clash is reported
// against. A scenario has only `variables`.
const BLOCKS = ['inputs', 'variables', 'outputs'];

// name -> declared type for one declaration block (`variables`, `inputs` or
// `outputs`); a name whose declaration has no string `type` maps to
// undefined. Built with fromEntries, so a name like `__proto__` stays a name.
function blockTypes(block) {
  if (!isPlainObject(block)) return {};
  return Object.fromEntries(Object.keys(block).map((name) => {
    const decl = block[name];
    return [name, decl && typeof decl.type === 'string' ? decl.type : undefined];
  }));
}

// The names a subscenario declares: `byBlock` (block -> Set of its names),
// `readable` (every declared name, once, in declaration order: what a step or
// assertion inside it may read), `types` (readable name -> the type its first
// declaration gives) and `clashes` (`{ name, first, second }` for a name
// declared again in a later block). The one reading of the declaration
// blocks: subscenario-checks and the resolver's call scope (expand.js, #446)
// both take it from here.
function declaredNames(sub) {
  const firstBlock = new Map(); // name -> the first block declaring it
  const byBlock = {};
  const typeEntries = []; // [name, type] pairs, made an object with fromEntries
  const clashes = [];
  for (const block of BLOCKS) {
    const blockTypesOf = blockTypes(sub && sub[block]);
    byBlock[block] = new Set(Object.keys(blockTypesOf));
    for (const name of byBlock[block]) {
      if (firstBlock.has(name)) {
        clashes.push({ name, first: firstBlock.get(name), second: block });
      } else {
        firstBlock.set(name, block);
        typeEntries.push([name, blockTypesOf[name]]);
      }
    }
  }
  // fromEntries, like blockTypes, so a name like `__proto__` stays a name.
  const types = Object.fromEntries(typeEntries);
  return { byBlock, readable: [...firstBlock.keys()], types, clashes };
}

module.exports = {
  VARIABLE_REFERENCE,
  variableReferences,
  ENV_REFERENCE,
  isEnvName,
  readEnv,
  envReferences,
  malformedEnvReferences,
  stepReferenceFields,
  assertionReferenceFields,
  blockTypes,
  declaredNames,
};
