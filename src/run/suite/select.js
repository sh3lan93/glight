'use strict';

// `glight suite [path...]` (#438): which scenarios it runs, in which order,
// decided before any device work.
//
// Each path is a scenario file or a directory. A directory contributes its
// `*.json` files, top level only (a `subscenarios/` directory under it is not
// swept in), sorted by name. With no path (#587) the one input is the
// workspace's scenarios directory (scenariosDir), read the same way; the
// default lives here only (inputsOf), read through safeDir like every
// workspace read: refused when linked or not a directory, no file when missing. Inputs keep the order given; a file named twice
// runs once, at its first place (deduped by resolved path). Every file is
// loaded strict through prepareScenario, the load `glight run` makes, and any
// refusal refuses the whole suite: a file that cannot be read cannot be
// filtered by its tags either. Then the tag filters: --include-tags keeps a
// scenario carrying any listed tag, --exclude-tags drops one carrying any
// listed tag, and exclude wins. Nothing left is invalid_input, with a hint
// naming the scenarios directory when no path was given.

const fs = require('fs');
const path = require('path');

const { fail } = require('../../output/envelope');
const { splitList } = require('../../config/coerce');
const { asArray } = require('../../util/as-array');
const { prepareScenario } = require('../prepare');
const { jsonFileNames } = require('../../util/json-file-names');
const { scenariosDir } = require('../../scenario/scenario-store');
const { safeDir } = require('../../workspace/safe-fs');
const { isTypedRefusal } = require('../../output/typed-refusal');
const { typedFail } = require('../../output/typed-fail');

function isDirectory(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    // Not there or not readable: left to the scenario load, which says why.
    return false;
  }
}

// The scenario files a path names: itself, or a directory's top-level *.json.
function filesOf(p) {
  if (!isDirectory(p)) return [p];
  return jsonFileNames(p).map((name) => path.join(p, name));
}

const GIVEN_PATHS_HINT =
  'Pass scenario files or directories holding *.json scenarios; --include-tags and --exclude-tags then filter them by their tags.';

// The scenarios directory as the user sees it, relative to the project root.
function noPathHint(projectRoot) {
  const shown = `${path.relative(projectRoot, scenariosDir(projectRoot)).split(path.sep).join('/')}/`;
  return `With no path, the suite is every *.json scenario at the top of ${shown}; save scenarios there or pass scenario files or directories. --include-tags and --exclude-tags then filter them by their tags.`;
}

// What the suite reads, and the hint for an empty selection: `{ files, hint }`,
// or `{ failure }` when the workspace's scenarios directory is refused. Given
// paths are the user's, read as named. No path means the workspace's scenarios
// directory, a workspace read and so made through safeDir as every one is: a
// linked or non-directory scenarios/ is refused with its typed kind; a missing
// one contributes no file (the empty selection then says what to do).
function inputsOf({ projectRoot, cwd, paths }) {
  const given = asArray(paths);
  if (given.length > 0) {
    return { files: [...new Set(given.flatMap((p) => filesOf(path.resolve(cwd, String(p)))))], hint: GIVEN_PATHS_HINT };
  }
  const dir = scenariosDir(projectRoot);
  let real;
  try {
    real = safeDir(projectRoot, dir, { missingOk: true });
  } catch (err) {
    if (isTypedRefusal(err)) return { failure: typedFail(err) };
    throw err;
  }
  return { files: real === null ? [] : filesOf(dir), hint: noPathHint(projectRoot) };
}

const hasAny = (scenario, tags) => asArray(scenario.tags).some((tag) => tags.includes(tag));

// `paths` as given (resolved against `cwd`; none means the workspace's
// scenarios directory), `includeTags` / `excludeTags` the raw comma lists
// (undefined when not given). Returns `{ selected: [{ scenario,
// file, sha256 }] }` or `{ failure: { envelope, exitKind } }`.
function selectScenarios({ validators, projectRoot, cwd = process.cwd(), paths, includeTags, excludeTags }) {
  const inputs = inputsOf({ projectRoot, cwd, paths });
  if (inputs.failure) return inputs;
  const { files, hint } = inputs;

  const loaded = [];
  for (const file of files) {
    const one = prepareScenario({ validators, projectRoot, file });
    if (one.failure) return one;
    loaded.push(one);
  }

  const include = includeTags === undefined ? null : splitList(includeTags);
  const exclude = excludeTags === undefined ? [] : splitList(excludeTags);
  const selected = loaded.filter(
    ({ scenario }) => (include === null || hasAny(scenario, include)) && !hasAny(scenario, exclude)
  );
  if (selected.length === 0) {
    const kind = 'invalid_input';
    return {
      failure: {
        envelope: fail(kind, 'no scenario selected', hint),
        exitKind: kind,
      },
    };
  }
  return { selected };
}

module.exports = { selectScenarios };
