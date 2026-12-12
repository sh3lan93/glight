'use strict';

// Masks step values in the device engine's log (#535). The pinned mobile-mcp
// logs every tool call to its stderr, which glight captures in
// .glight/.session/daemon.log (src/device/session-log.js):
//
//   Invoking mobile_open_url with args: {"device":"…","url":"myapp://x?t=hunter2"}
//   => Opened URL: myapp://x?t=hunter2
//   Tool '<description>' failed: <message> stack: <stack>
//
// The last one is a real exception (not an ActionableError), whose message can
// echo the argument: adb's `Command failed: adb … shell input text hunter2` or
// `… am start -d <url>`. The tools and arguments masked are VALUE_ARGS
// (mobile-mcp-tools.js, derived from the action catalog): every primitive a
// step's value text can reach. The engine never knows which value is secret,
// and neither does a daemon that serves many verbs, so ALL of their values are
// masked, secret or not. Every other line passes through unchanged.
//
// tests/unit/device/engine-log-filter.test.js reads the pinned engine's source
// and fails when these shapes change, so an engine bump cannot silently start
// writing a value this filter no longer recognises.

const { MASK } = require('../util/mask');
const { ownValue } = require('../util/own-key');
const { VALUE_ARGS, valueArgsOf } = require('./mobile-mcp-tools');

// What the pinned engine writes for each tool in VALUE_ARGS: the description
// its failure line names, and the start of its response, which echoes the
// value right after it. Every VALUE_ARGS tool needs an entry (the module throws
// at load otherwise), and the contract test pins each against the engine.
const ENGINE_SHAPES = Object.freeze({
  mobile_type_keys: Object.freeze({
    description: 'Type text into the focused element',
    response: 'Typed text: ',
  }),
  mobile_open_url: Object.freeze({
    description:
      'Open an http:// or https:// URL in the browser on device. Other URL schemes, such as app deep links, ' +
      'are rejected unless the server was started with MOBILEMCP_ALLOW_UNSAFE_URLS=1.',
    response: 'Opened URL: ',
  }),
  mobile_press_button: Object.freeze({ description: 'Press a button on device', response: 'Pressed the button: ' }),
  mobile_install_app: Object.freeze({ description: 'Install an app on mobile device', response: 'Installed app from ' }),
  mobile_set_orientation: Object.freeze({
    description: 'Change the screen orientation of the device',
    response: 'Changed device orientation to ',
  }),
});
const missingShapes = Object.keys(VALUE_ARGS).filter((tool) => !Object.hasOwn(ENGINE_SHAPES, tool));
if (missingShapes.length > 0) {
  throw new Error(`engine-log-filter: no engine log shape for ${missingShapes.join(', ')}`);
}
const MASKED_TOOLS = Object.keys(VALUE_ARGS);

// The engine's batch tool runs other tools as steps, with their args in `arguments`.
const BATCH_TOOL = 'mobile_batch_commands';

const INVOKING = /^Invoking (\S+) with args: (.*)$/;
const STACK_FRAME = /^\s+at /;
const shapeOf = (tool) => ownValue(ENGINE_SHAPES, tool);
const failedLine = (tool) => `Tool '${shapeOf(tool).description}' failed: `;
// A failed step of the batch tool, in the batch's response.
const batchStepFailed = (tool) => `(${tool}) failed: `;

const lineBreaks = (text) => (typeof text === 'string' ? text.split('\n').length - 1 : 0);

// Masks the value arguments of an `Invoking` line's args, and returns, per
// tool, the line breaks the masked values held: the response echoes the value
// raw, so each break there starts a line this filter has to mask as well.
function maskInvocation(name, json) {
  let args;
  try {
    args = JSON.parse(json);
  } catch (_) {
    // Not the JSON the engine writes: mask all of it rather than guess.
    return { args: MASK, breaks: [] };
  }
  const breaks = [];
  const mask = (tool, a) => {
    if (!a || typeof a !== 'object') return;
    let held = 0;
    for (const key of valueArgsOf(tool)) {
      if (!(key in a)) continue;
      held += lineBreaks(a[key]);
      a[key] = MASK;
    }
    breaks.push({ tool, breaks: held });
  };
  if (valueArgsOf(name).length > 0) mask(name, args);
  if (name === BATCH_TOOL && args && Array.isArray(args.steps)) {
    for (const step of args.steps) if (step && valueArgsOf(step.name).length > 0) mask(step.name, step.arguments);
  }
  return { args: JSON.stringify(args), breaks };
}

// A line filter with state across lines. write(chunk) returns the masked text
// of every line the chunk completes; end() the masked trailing partial line.
function createEngineLogFilter() {
  let partial = '';
  // Per tool, line breaks of the values invoked and not yet echoed, oldest first.
  const pending = new Map(MASKED_TOOLS.map((tool) => [tool, []]));
  const take = (tool) => pending.get(tool).shift() || 0;
  // Lines still to mask whole: the rest of a multi-line value.
  let maskLines = 0;
  // Inside a failed value call's message, until its stack frames begin.
  let inFailure = false;

  // The masked line when `line` holds `marker` for one of the tools, else null.
  function maskAfter(line, markerOf, onMatch) {
    for (const tool of MASKED_TOOLS) {
      const marker = markerOf(tool);
      const at = line.indexOf(marker);
      if (at !== -1) {
        onMatch(tool);
        return `${line.slice(0, at + marker.length)}${MASK}`;
      }
    }
    return null;
  }

  function filterLine(line) {
    const invoking = INVOKING.exec(line);
    if (invoking) {
      inFailure = false;
      maskLines = 0;
      if (valueArgsOf(invoking[1]).length === 0 && invoking[1] !== BATCH_TOOL) return line;
      const { args, breaks } = maskInvocation(invoking[1], invoking[2]);
      for (const b of breaks) pending.get(b.tool).push(b.breaks);
      return `Invoking ${invoking[1]} with args: ${args}`;
    }
    const failed = maskAfter(line, failedLine, (tool) => {
      take(tool);
      inFailure = true;
      maskLines = 0;
    });
    if (failed !== null) return failed;
    if (inFailure) {
      if (STACK_FRAME.test(line)) {
        inFailure = false;
        return line;
      }
      return MASK;
    }
    const stepFailed = maskAfter(line, batchStepFailed, take);
    if (stepFailed !== null) return stepFailed;
    const echoed = maskAfter(line, (tool) => shapeOf(tool).response, (tool) => {
      maskLines = take(tool);
    });
    if (echoed !== null) return echoed;
    if (maskLines > 0) {
      maskLines -= 1;
      return MASK;
    }
    return line;
  }

  function write(chunk) {
    const lines = (partial + String(chunk)).split('\n');
    partial = lines.pop();
    return lines.map((l) => `${filterLine(l)}\n`).join('');
  }

  function end() {
    const rest = partial;
    partial = '';
    return rest === '' ? '' : filterLine(rest);
  }

  return { write, end };
}

// Pipes an engine's stderr `stream` through the filter into the file
// descriptor `fd`, synchronously, so the log keeps the engine's order. Returns
// { drained, stop }: `drained` settles once the stream ended (the trailing
// partial line written); stop() writes nothing more, for a caller that is about
// to close `fd` (a later write could land in a file that reused the number).
function pipeEngineLog(stream, fd, { fs = require('fs') } = {}) {
  const filter = createEngineLogFilter();
  let stopped = false;
  const out = (text) => {
    if (stopped || text === '') return;
    try {
      fs.writeSync(fd, text);
    } catch (_) {
      // Full disk, closed fd: the log is diagnostics, never a failure.
    }
  };
  const drained = new Promise((resolve) => {
    stream.on('data', (chunk) => out(filter.write(chunk)));
    const finish = () => {
      out(filter.end());
      resolve();
    };
    stream.once('end', finish);
    stream.once('close', finish);
    stream.once('error', finish);
  });
  return {
    drained,
    stop() {
      stopped = true;
    },
  };
}

module.exports = { ENGINE_SHAPES, BATCH_TOOL, createEngineLogFilter, pipeEngineLog };
