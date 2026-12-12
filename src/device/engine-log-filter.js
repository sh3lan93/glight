'use strict';

// Masks typed text in the device engine's log (#535). The pinned mobile-mcp
// logs every tool call to its stderr, which glight captures in
// .glight/.session/daemon.log (src/device/session-log.js):
//
//   Invoking mobile_type_keys with args: {"device":"…","text":"hunter2"}
//   => Typed text: hunter2
//   Tool 'Type text into the focused element' failed: <message> stack: <stack>
//
// The last one is a real exception (not an ActionableError), whose message can
// echo the text: adb's `Command failed: adb … shell input text hunter2`.
// The engine never knows which text is secret, and neither does a daemon that
// serves many verbs, so ALL typed text is masked, secret or not. Every other
// line passes through unchanged.
//
// tests/unit/device/engine-log-filter.test.js reads the pinned engine's source
// and fails when these shapes change, so an engine bump cannot silently start
// writing text this filter no longer recognises.

const { MASK } = require('../util/mask');
const { TYPE_TOOL } = require('./mobile-mcp-tools');

// The engine's description of TYPE_TOOL, which is what its failure line names.
const TYPE_DESCRIPTION = 'Type text into the focused element';
// The engine's batch tool runs TYPE_TOOL as a step, with its args in `arguments`.
const BATCH_TOOL = 'mobile_batch_commands';

const INVOKING = /^Invoking (\S+) with args: (.*)$/;
const TYPED = 'Typed text: ';
const TYPE_FAILED = `Tool '${TYPE_DESCRIPTION}' failed: `;
// A failed type step of the batch tool, in the batch's response.
const BATCH_TYPE_FAILED = `(${TYPE_TOOL}) failed: `;
const STACK_FRAME = /^\s+at /;

const lineBreaks = (text) => (typeof text === 'string' ? text.split('\n').length - 1 : 0);

// Masks the text of an `Invoking` line's args, and returns the line breaks the
// masked texts held: the response echoes the text raw, so each break there
// starts a line this filter has to mask as well.
function maskInvocation(name, json) {
  let args;
  try {
    args = JSON.parse(json);
  } catch (_) {
    // Not the JSON the engine writes: mask all of it rather than guess.
    return { args: MASK, breaks: [] };
  }
  const breaks = [];
  const mask = (a) => {
    if (a && typeof a === 'object' && 'text' in a) {
      breaks.push(lineBreaks(a.text));
      a.text = MASK;
    }
  };
  if (name === TYPE_TOOL) mask(args);
  if (name === BATCH_TOOL && args && Array.isArray(args.steps)) {
    for (const step of args.steps) if (step && step.name === TYPE_TOOL) mask(step.arguments);
  }
  return { args: JSON.stringify(args), breaks };
}

// A line filter with state across lines. write(chunk) returns the masked text
// of every line the chunk completes; end() the masked trailing partial line.
function createEngineLogFilter() {
  let partial = '';
  // Line breaks of the texts invoked and not yet echoed, oldest first.
  const pending = [];
  // Lines still to mask whole: the rest of a multi-line typed text.
  let maskLines = 0;
  // Inside a failed type call's message, until its stack frames begin.
  let inFailure = false;

  function filterLine(line) {
    const invoking = INVOKING.exec(line);
    if (invoking && (invoking[1] === TYPE_TOOL || invoking[1] === BATCH_TOOL)) {
      inFailure = false;
      maskLines = 0;
      const { args, breaks } = maskInvocation(invoking[1], invoking[2]);
      pending.push(...breaks);
      return `Invoking ${invoking[1]} with args: ${args}`;
    }
    if (invoking) {
      inFailure = false;
      maskLines = 0;
      return line;
    }
    const failed = line.indexOf(TYPE_FAILED);
    if (failed !== -1) {
      pending.shift();
      inFailure = true;
      maskLines = 0;
      return `${line.slice(0, failed + TYPE_FAILED.length)}${MASK}`;
    }
    if (inFailure) {
      if (STACK_FRAME.test(line)) {
        inFailure = false;
        return line;
      }
      return MASK;
    }
    const stepFailed = line.indexOf(BATCH_TYPE_FAILED);
    if (stepFailed !== -1) {
      pending.shift();
      return `${line.slice(0, stepFailed + BATCH_TYPE_FAILED.length)}${MASK}`;
    }
    const typed = line.indexOf(TYPED);
    if (typed !== -1) {
      maskLines = pending.length > 0 ? pending.shift() : 0;
      return `${line.slice(0, typed + TYPED.length)}${MASK}`;
    }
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

module.exports = { TYPE_DESCRIPTION, BATCH_TOOL, createEngineLogFilter, pipeEngineLog };
