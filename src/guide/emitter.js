'use strict';

// Reasoning-delivery floor for the `glight` CLI.
//
// emitGuide / emitSchema / emitBootstrap produce RAW content an agent injects
// directly into its own context (markdown / JSON schema / text). They do NOT
// wrap their output in the JSON envelope — only the CLI's ERROR paths (unknown
// topic/name) do that. See src/cli.js for the raw-vs-envelope wiring.
//
// Every guide honours the contracts the lint guards enforce: no
// `{{placeholder}}` tokens, no leaked `mobile_*` tool names (the agent drives
// the device only through `glight` verbs), and no OS / OS-specific tooling
// words — per-OS facts are reached through the semantic actions, never named
// here. Every workspace gets the same guide: 3.0 removed workspace modes
// (#552, PRD #546).

const fs = require('fs');
const path = require('path');

const { interpolate } = require('./placeholders');
const { EXIT } = require('../output/envelope');
// Re-exported for tests/lint/semantic-actions.test.js, which reads the
// semantic actions from here.
const { SEMANTIC_ACTIONS } = require('../device/semantic-press');
const { ownValue } = require('../util/own-key');

// Each topic's prose lives in one markdown content file, `<topic>.md`, carrying
// `{{placeholder}}` tokens. It is emitted by loading that file and running it
// through interpolate(...), which fills tokens from the workspace config and
// applies a fallback so no `{{` survives. guideSourceFiles() is the one place
// that names the file; tests reach the sources through it
// (tests/helpers/guide-sources.js).
const CONTENT_DIR = path.resolve(__dirname, 'content');

// The variant files a topic was split into before #555. One left beside
// `<topic>.md` would ship unchecked, so it is refused.
const RETIRED_VARIANTS = ['aware', 'agnostic'];

// The content files a topic is emitted from, as `[{ file }]` with an absolute
// `file`. `contentDir` is internal (tests point it at a temp dir); the CLI
// never sets it.
function guideSourceFiles(topic, { contentDir = CONTENT_DIR } = {}) {
  const leftover = RETIRED_VARIANTS.map((v) => `${topic}.${v}.md`).filter((name) =>
    fs.existsSync(path.join(contentDir, name))
  );
  if (leftover.length > 0) {
    throw new Error(`guide topic ${topic} is one ${topic}.md, so delete ${leftover.join(' and ')}`);
  }
  return [{ file: path.join(contentDir, `${topic}.md`) }];
}

const SCENARIO_SCHEMA = path.resolve(__dirname, '../schemas/scenario_schema.json');
const RESULT_SCHEMA = path.resolve(__dirname, '../schemas/result_schema.json');
const CONFIG_SCHEMA = path.resolve(__dirname, '../schemas/config_schema.json');
const SUBSCENARIO_SCHEMA = path.resolve(__dirname, '../schemas/subscenario_schema.json');

const TOPICS = {
  generate:
    'Author a test scenario. The agent drives `glight elements`/`tap`/`type`/`swipe`/`press` to explore the app, then assembles a scenario JSON validated with `glight validate` against `glight schema scenario`.',
  execute:
    'Run a scenario. The agent replays each step through `glight` action verbs, evaluates checks with `glight assert`, and records progress with `glight result add-step` / `glight result finalize`.',
  setup:
    'Initialise the workspace. `glight setup` scaffolds the .glight/ workspace and a config; `glight config get/set` reads and updates it.',
};

function emitGuide(topic, { projectRoot, contentDir } = {}) {
  if (!ownValue(TOPICS, topic)) {
    throw new Error(`unknown guide topic: ${topic}`);
  }
  const [{ file }] = guideSourceFiles(topic, { contentDir });
  return interpolate(fs.readFileSync(file, 'utf8'), { projectRoot });
}

const SCHEMA_FILES = {
  scenario: SCENARIO_SCHEMA,
  result: RESULT_SCHEMA,
  config: CONFIG_SCHEMA,
  subscenario: SUBSCENARIO_SCHEMA,
};

// The names `glight schema` accepts, in the order its hint lists them.
const SCHEMA_NAMES = Object.freeze(Object.keys(SCHEMA_FILES));

function emitSchema(name) {
  const file = ownValue(SCHEMA_FILES, name);
  if (!file) {
    throw new Error(`unknown schema name: ${name}`);
  }
  return fs.readFileSync(file, 'utf8');
}

function emitBootstrap() {
  const verbs = [
    ['elements', 'list the UI elements currently on screen'],
    ['tap', 'tap at absolute screen coordinates'],
    ['long-press', 'long-press at absolute screen coordinates (optional --duration <ms>)'],
    ['double-tap', 'double-tap at absolute screen coordinates'],
    ['type', 'type text into the focused element'],
    ['swipe', 'swipe in a cardinal direction'],
    ['press', 'press a system/hardware button or semantic action'],
    ['launch', 'launch an installed app by its package/bundle id, restarting it if running (--resume keeps its state)'],
    ['terminate', 'stop a running app by its package/bundle id'],
    ['install', 'install an app from a local artifact path'],
    ['uninstall', 'uninstall an app by its package/bundle id'],
    ['open-url', 'open a URL (deep link or web) on the device'],
    ['orientation', 'set the device orientation (portrait | landscape)'],
    ['screenshot', 'save a screenshot to a path'],
    ['assert', 'evaluate an assertion against the current screen'],
    ['validate', 'validate a scenario or subscenario file against its schema'],
    ['run', `replay a scenario unattended and finalize its result (exit ${EXIT.OK} passed, ${EXIT.TEST_FAILED} test_failed, ${EXIT.INCOMPLETE} incomplete, ${EXIT.DEVICE} no verdict: an engine timeout or a device failure)`],
    ['result', 'record step results and finalize a run'],
    ['setup', 'scaffold the workspace and write a config'],
    ['config', 'get/set values in the workspace config'],
    ['doctor', 'report whether the agent integration `glight init` installed is missing or out of date'],
    ['guide', 'print the guide for a workflow topic'],
    ['schema', 'print the scenario, result, or config JSON schema'],
  ];

  const lines = [];
  lines.push('# glight bootstrap');
  lines.push('');
  lines.push('Verb map:');
  for (const [verb, desc] of verbs) {
    lines.push(`- \`glight ${verb}\` — ${desc}`);
  }
  lines.push('');
  lines.push('Invariants:');
  lines.push('- Run `glight guide <topic>` before first using a workflow.');
  lines.push('- Drive the device ONLY through `glight` verbs.');
  lines.push('- Platform-agnostic: never rely on a stable element id from the view hierarchy.');
  lines.push('- Every action verb returns a JSON envelope ({ ok, data } or { ok:false, error }).');
  lines.push('');
  return lines.join('\n');
}

module.exports = { emitGuide, guideSourceFiles, emitSchema, emitBootstrap, TOPICS, SEMANTIC_ACTIONS, SCHEMA_NAMES };
