'use strict';

// #535: the engine logs every typed text to its stderr, which glight keeps in
// daemon.log. engine-log-filter masks it on the way in.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { PassThrough } = require('stream');

const { TYPE_TOOL } = require('../../../src/device/mobile-mcp-tools');
const {
  TYPE_DESCRIPTION,
  BATCH_TOOL,
  createEngineLogFilter,
  pipeEngineLog,
} = require('../../../src/device/engine-log-filter');

const SECRET = 'hunter2';

// Run `text` through one filter in the given chunks.
function filterChunks(chunks) {
  const f = createEngineLogFilter();
  return chunks.map((c) => f.write(c)).join('') + f.end();
}
const filterAll = (text) => filterChunks([text]);

// Lines exactly as the pinned engine writes them (lib/server.js: the tool
// wrapper's trace calls, the mobile_type_keys response, logger.js's
// console.error appending the newline).
const invoking = (name, args) => `Invoking ${name} with args: ${JSON.stringify(args)}\n`;
const typeArgs = (text, submit = false) => ({ device: 'emulator-5554', text, submit });

describe('createEngineLogFilter', () => {
  test('masks the text of a mobile_type_keys invocation and its response', () => {
    const out = filterAll(`${invoking(TYPE_TOOL, typeArgs(SECRET))}=> Typed text: ${SECRET}\n`);
    expect(out).toBe(
      `Invoking mobile_type_keys with args: {"device":"emulator-5554","text":"***","submit":false}\n=> Typed text: ***\n`
    );
  });

  test('every other tool line passes through unchanged', () => {
    const lines = [
      'mobile-mcp 1.0.21 (mcp sdk 1.29.0) server running on stdio',
      invoking('mobile_click_on_screen_at_coordinates', { device: 'd', x: 1, y: 2 }).trimEnd(),
      '=> Clicked on screen at coordinates: 1, 2',
      invoking('mobile_launch_app', { device: 'd', packageName: 'com.example' }).trimEnd(),
      '=> Launched app com.example',
      '=> 1 content blocks',
      'Screenshot taken: 1234 bytes, 1080x2400',
      "Tool 'Click on the screen at given x,y coordinates' failed: boom stack: Error: boom",
      '    at Object.<anonymous> (/x/server.js:1:1)',
      '',
    ].join('\n');
    expect(filterAll(lines)).toBe(lines);
  });

  test('a typed text with line breaks is masked on every line it spans', () => {
    const text = `${SECRET}\nsecond\nthird`;
    const out = filterAll(`${invoking(TYPE_TOOL, typeArgs(text))}=> Typed text: ${text}\n=> Clicked\n`);
    expect(out).not.toMatch(/hunter2|second|third/);
    expect(out.split('\n')).toEqual([
      'Invoking mobile_type_keys with args: {"device":"emulator-5554","text":"***","submit":false}',
      '=> Typed text: ***',
      '***',
      '***',
      '=> Clicked',
      '',
    ]);
  });

  test('a failed type call masks its message, including a multi-line one, and keeps the stack frames', () => {
    const message = `Command failed: adb -s emulator-5554 shell input text ${SECRET}\nadb: device offline`;
    const log =
      invoking(TYPE_TOOL, typeArgs(SECRET)) +
      `Tool '${TYPE_DESCRIPTION}' failed: ${message} stack: Error: ${message}\n` +
      '    at checkExecSyncError (node:child_process:890:11)\n' +
      '    at AndroidRobot.adb (/x/android.js:1:1)\n' +
      '=> Clicked\n';
    const out = filterAll(log);
    expect(out).not.toContain(SECRET);
    expect(out).not.toContain('device offline');
    expect(out.split('\n')).toEqual([
      'Invoking mobile_type_keys with args: {"device":"emulator-5554","text":"***","submit":false}',
      `Tool '${TYPE_DESCRIPTION}' failed: ***`,
      '***',
      '***',
      '    at checkExecSyncError (node:child_process:890:11)',
      '    at AndroidRobot.adb (/x/android.js:1:1)',
      '=> Clicked',
      '',
    ]);
  });

  test('the batch tool: a type step is masked in the args and in each step result', () => {
    const args = {
      device: 'd',
      steps: [
        { name: 'mobile_click_on_screen_at_coordinates', arguments: { x: 1, y: 2 } },
        { name: TYPE_TOOL, arguments: { text: SECRET } },
      ],
    };
    const out = filterAll(
      invoking(BATCH_TOOL, args) +
        '=> Step 1 (mobile_click_on_screen_at_coordinates): Clicked on screen at coordinates: 1, 2\n' +
        `Step 2 (mobile_type_keys): Typed text: ${SECRET}\n`
    );
    expect(out).not.toContain(SECRET);
    expect(out).toContain('"arguments":{"x":1,"y":2}');
    expect(out).toContain('"arguments":{"text":"***"}');
    expect(out).toContain('Step 2 (mobile_type_keys): Typed text: ***\n');
  });

  test('the batch tool: a failed type step is masked', () => {
    const out = filterAll(`=> Step 1 (mobile_type_keys) failed: Command failed: adb shell input text ${SECRET}\n`);
    expect(out).toBe('=> Step 1 (mobile_type_keys) failed: ***\n');
  });

  test('args that are not JSON are masked whole', () => {
    expect(filterAll(`Invoking ${TYPE_TOOL} with args: {"text":"${SECRET}"\n`)).toBe(
      `Invoking ${TYPE_TOOL} with args: ***\n`
    );
  });

  test.each([
    ['split mid-line', (s) => [s.slice(0, 40), s.slice(40)]],
    ['split inside the secret', (s) => { const i = s.indexOf(SECRET) + 3; return [s.slice(0, i), s.slice(i)]; }],
    ['one byte at a time', (s) => s.split('')],
  ])('chunk boundaries do not matter: %s', (_name, split) => {
    const log = `${invoking(TYPE_TOOL, typeArgs(SECRET))}=> Typed text: ${SECRET}\n`;
    expect(filterChunks(split(log))).toBe(filterAll(log));
    expect(filterChunks(split(log))).not.toContain(SECRET);
  });

  test('a trailing partial line is filtered and flushed on end', () => {
    const f = createEngineLogFilter();
    expect(f.write(`${invoking(TYPE_TOOL, typeArgs(SECRET))}=> Typed text: ${SECRET}`)).toBe(
      'Invoking mobile_type_keys with args: {"device":"emulator-5554","text":"***","submit":false}\n'
    );
    expect(f.end()).toBe('=> Typed text: ***');
    expect(f.end()).toBe('');
  });
});

describe('pipeEngineLog', () => {
  let dir;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'glight-englog-'));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  test('writes the filtered stream to the fd, flushing the partial line at the end', async () => {
    const file = path.join(dir, 'daemon.log');
    const fd = fs.openSync(file, 'a');
    const stream = new PassThrough();
    const { drained } = pipeEngineLog(stream, fd);
    stream.write(invoking(TYPE_TOOL, typeArgs(SECRET)).slice(0, 30));
    stream.write(invoking(TYPE_TOOL, typeArgs(SECRET)).slice(30));
    stream.end(`=> Typed text: ${SECRET}`);
    await drained;
    fs.closeSync(fd);
    expect(fs.readFileSync(file, 'utf8')).toBe(
      'Invoking mobile_type_keys with args: {"device":"emulator-5554","text":"***","submit":false}\n=> Typed text: ***'
    );
  });

  test('after stop() nothing more is written', async () => {
    const writes = [];
    const stream = new PassThrough();
    const { drained, stop } = pipeEngineLog(stream, 7, { fs: { writeSync: (fd, t) => writes.push([fd, t]) } });
    stream.write('one\n');
    await new Promise((r) => setImmediate(r));
    stop();
    stream.end('two\n');
    await drained;
    expect(writes).toEqual([[7, 'one\n']]);
  });
});

// The filter relies on the exact lines the pinned engine logs. Re-read them
// from its source so a bump that changes one fails here, not silently in a log.
describe('pinned engine log contract', () => {
  const lib = path.dirname(require.resolve('@mobilenext/mobile-mcp/lib/server.js'));
  const server = fs.readFileSync(path.join(lib, 'server.js'), 'utf8');

  test('server.js logs exactly the lines the filter knows', () => {
    const calls = [...server.matchAll(/\(0, logger_1\.(?:trace|error)\)\((.*)\);/g)].map((m) => m[1]);
    expect(calls).toEqual([
      '`Invoking ${name} with args: ${JSON.stringify(args)}`',
      '`=> ${response.length} content blocks`',
      '`=> ${response}`',
      "`Tool '${description}' failed: ${error.message} stack: ${error.stack}`",
      '`Screenshot taken: ${screenshot.length} bytes, ${screenshotSize.width}x${screenshotSize.height}`',
    ]);
  });

  test('mobile_type_keys takes `text`, answers `Typed text: <text>` and has the description the failure line names', () => {
    const start = server.indexOf(`tool("${TYPE_TOOL}"`);
    expect(start).toBeGreaterThan(-1);
    const body = server.slice(start, server.indexOf('tool("', start + 1));
    expect(body.startsWith(`tool("${TYPE_TOOL}", "Type Text", "${TYPE_DESCRIPTION}", {`)).toBe(true);
    expect(body).toContain('text: zod_1.z.string()');
    expect(body).toContain('return `Typed text: ${text}`;');
  });

  test('the batch tool passes a step its args under `arguments` and echoes each result on its own line', () => {
    expect(server).toContain(`tool("${BATCH_TOOL}"`);
    expect(server).toContain('arguments: zod_1.z.record(');
    expect(server).toContain('results.push(`Step ${i + 1} (${step.name}): ${textOf(output)}`);');
    expect(server).toContain('results.push(`Step ${i + 1} (${step.name}) failed: ${error.message}`);');
  });

  test('the logger writes each message as one console.error call', () => {
    const logger = fs.readFileSync(path.join(lib, 'logger.js'), 'utf8');
    expect(logger).toContain('console.error(message);');
  });
});
