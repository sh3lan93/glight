'use strict';

const { onScreenMatches: evaluatorOnScreenMatches } = require('../assertion/evaluator');
const { withDeadline, TIMED_OUT, CRASH_PROBE_TIMEOUT_MS } = require('../device/failure-probe');
const { resolveTimeoutScale, scaleMs } = require('../device/timeout-scale');
const { isTimeoutError } = require('../device/device-call');
const { normalizeCrashes, crashIdRefusal } = require('../device/crash-model');

// The facts of a failure (#618): what the screen showed, whether the target
// was there, which app was in front and whether the app crashed. `glight run`
// and the agent's `--evidence` both build them here, so the two paths cannot
// disagree.
//
// Three rules hold everything in this file:
//
// - NO SECOND INTERSECT RULE. Whether a target is on screen is the
//   evaluator's `onScreenMatches`, the one the resolver (src/run/resolve.js)
//   and `element_visible` use. targetState only names its answer.
//
// - EVIDENCE NEVER CHANGES THE OUTCOME. Every read is bounded by the crash
//   probe's deadline (src/device/failure-probe.js, reused, not copied),
//   stretched by GLIGHT_TIMEOUT_SCALE, and nothing here throws. A read that
//   fails is a null fact; a crash status that cannot be earned is `unknown`.
//   After the first read that times out, nothing more is read: the device is
//   not answering, and each further read would only add another limit to a
//   run that has already failed.
//
// - A CRASH IS THE APP'S ONLY ON ITS OWN EVIDENCE. A new report counts when
//   its process is the app ID, or, on iOS only, when its own text's JSON
//   header names the app ID as `bundleID` exactly. The engine names an iOS
//   report by its program (`Runner` for every Flutter app), so a name alone
//   is never enough, a name is never learnt from one report and applied to
//   another, and a report's text is never read on Android. `none` needs both
//   lists read with nothing new; anything else uncertain is `unknown`.

// The most elements one entry keeps (the schema's maxItems).
const MAX_EVIDENCE_ELEMENTS = 300;

// --- What a step read --------------------------------------------------------

// A view of `bridge` that remembers the last answer of listElements() and
// getScreenSize(). Only answers that arrived count: a read that failed leaves
// the previous one. It makes no call of its own, so a run's call log is the
// same with it as without it. Every other property passes through, with
// functions bound to the real bridge so a class instance keeps its `this`.
const WATCHED = new Set(['listElements', 'getScreenSize']);

function watchReads(bridge) {
  let elements = null;
  let screenSize = null;
  const keep = (prop, value) => {
    if (prop === 'listElements' && Array.isArray(value)) elements = value;
    if (prop === 'getScreenSize' && value && typeof value === 'object') screenSize = value;
  };
  const proxy = new Proxy(bridge, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target);
      if (typeof value !== 'function') return value;
      if (!WATCHED.has(prop)) return value.bind(target);
      return (...args) => Promise.resolve(value.apply(target, args)).then((answer) => {
        keep(prop, answer);
        return answer;
      });
    },
  });
  return {
    bridge: proxy,
    last: () => ({ elements, screenSize }),
    reset: () => {
      elements = null;
      screenSize = null;
    },
  };
}

// What the failing step had read, noted against the error that stopped it,
// with the step it was (its id as the result records it, and its target and
// target_pattern). The first note wins: a sub-step that stopped a `call`
// notes its own id and list, and the calling step passing the same error up
// must not replace it.
const notes = new WeakMap();

function noteStepEvidence(error, {
  elements = null, screenSize = null, step_id = null, target = null, pattern = null,
} = {}) {
  if (!error || typeof error !== 'object') return;
  if (notes.has(error)) return;
  notes.set(error, { elements, screenSize, step_id, target, pattern });
}

function stepEvidenceOf(error) {
  if (!error || typeof error !== 'object') return null;
  return notes.get(error) || null;
}

// --- The target and the entry ----------------------------------------------

// `on_screen`, `off_screen`, `not_listed`, or null when there is nothing to
// classify (no target and no pattern) or nothing to classify it against (no
// element list, no screen size, a pattern that is not a regex).
function targetState(elements, screenSize, { target, pattern } = {}, evaluator = { onScreenMatches: evaluatorOnScreenMatches }) {
  const hasTarget = typeof target === 'string' && target.trim() !== '';
  const hasPattern = typeof pattern === 'string' && pattern !== '';
  if (!hasTarget && !hasPattern) return null;
  if (!Array.isArray(elements)) return null;
  if (!screenSize || typeof screenSize !== 'object') return null;
  let split;
  try {
    split = evaluator.onScreenMatches(elements, screenSize, {
      target: hasTarget ? target : undefined,
      pattern: hasPattern ? pattern : undefined,
    });
  } catch (_) {
    return null;
  }
  if (split.shown.length > 0) return 'on_screen';
  if (split.offScreen.length > 0) return 'off_screen';
  return 'not_listed';
}

const orNull = (v) => (v === undefined || v === null ? null : v);

// The stored element list: at most MAX_EVIDENCE_ELEMENTS, each with only the
// four fields a reader needs to see what the screen showed.
function evidenceElements(list) {
  if (!Array.isArray(list)) return { elements: null, elements_truncated: false };
  const elements = list.slice(0, MAX_EVIDENCE_ELEMENTS).map((e) => ({
    text: orNull(e && e.text),
    label: orNull(e && e.accessibility_label),
    type: orNull(e && e.type),
    bounds: orNull(e && e.bounds),
  }));
  return { elements, elements_truncated: list.length > MAX_EVIDENCE_ELEMENTS };
}

// One `failure_evidence.failures[]` entry.
function failureEntry({ step_id, assertion_id = null, by, timed_out = false, target, pattern, elements, screenSize } = {}, evaluator) {
  return {
    step_id,
    assertion_id,
    by,
    timed_out,
    target_state: targetState(elements, screenSize, { target, pattern }, evaluator),
    ...evidenceElements(elements),
  };
}

// --- Bounded reads ------------------------------------------------------------

// The limit on each read: the crash probe's, stretched like the engine's own.
function evidenceLimitMs(env = process.env) {
  return scaleMs(CRASH_PROBE_TIMEOUT_MS, resolveTimeoutScale(env));
}

// One read, `{ value }`, `{ unread: true, error }` or `{ timedOut: true }`.
// An engine timeout and the deadline are the same fact: the device did not
// answer in time. Never rejects.
async function boundedRead(fn, limitMs) {
  try {
    const value = await withDeadline(Promise.resolve().then(fn), limitMs);
    if (value === TIMED_OUT) return { timedOut: true };
    return { value };
  } catch (error) {
    if (isTimeoutError(error)) return { timedOut: true };
    return { unread: true, error };
  }
}

// --- The crash comparison -----------------------------------------------------

// The `bundleID` of a report's JSON first line, or null.
function headerBundleId(text) {
  if (typeof text !== 'string') return null;
  const first = text.split(/\r?\n/, 1)[0];
  try {
    const header = JSON.parse(first);
    return header && typeof header === 'object' && typeof header.bundleID === 'string' ? header.bundleID : null;
  } catch (_) {
    return null;
  }
}

// Whether one new report is the app's. `readText(id)` is a bounded read of the
// report's text in boundedRead's shape; it is called at most once, and only on
// iOS for an id the engine may be given.
async function isAppReport(report, { appId, platform, readText } = {}) {
  const no = { match: false, timedOut: false };
  if (!report || typeof report !== 'object' || typeof appId !== 'string' || appId === '') return no;
  if (report.process === appId) return { match: true, timedOut: false };
  if (platform !== 'ios' || typeof readText !== 'function') return no;
  if (crashIdRefusal(report.id) !== null) return no;
  let read;
  try {
    read = await readText(report.id);
  } catch (_) {
    return no;
  }
  if (read && read.timedOut) return { match: false, timedOut: true };
  if (!read || read.unread) return no;
  return { match: headerBundleId(read.value) === appId, timedOut: false };
}

// `found`, `none` or `unknown`, from the crash lists at the start and after
// the stop (null for a list that was not read). A report is new when it has
// no id or its id is not in the start list; times are never compared. A
// report whose process is the app ID counts without a read; the texts are
// read in list order and reading stops at the first that names the app, or
// at the first timeout. `matched` holds every report counted as the app's,
// id-less ones included: the caller adds only those with an id to `crashes`.
//
// `platform` is the device's platform, or a function that reads it in
// boundedRead's shape (the agent's path, which has not looked the device up):
// it is called at most once, and only when a new report with an id the
// engine may be given is not the app's by its process, the one case whose
// answer depends on the platform.
async function crashVerdict({ start, end, appId, platform, readText } = {}) {
  const unknown = (timedOut = false) => ({ crash: 'unknown', matched: [], timedOut });
  if (!Array.isArray(start) || !Array.isArray(end)) return unknown();
  const seen = new Set(start.map((r) => r && r.id).filter((id) => typeof id === 'string'));
  const fresh = end.filter((r) => r && (typeof r.id !== 'string' || !seen.has(r.id)));
  if (fresh.length === 0) return { crash: 'none', matched: [], timedOut: false };

  const matched = [];
  let reading = true;
  let timedOut = false;
  let readPlatform = typeof platform === 'function' ? platform : null;
  let known = readPlatform ? null : platform;
  for (const r of fresh) {
    if (readPlatform && reading && r.process !== appId && crashIdRefusal(r.id) === null) {
      const got = await readPlatform();
      readPlatform = null;
      if (got && got.timedOut) {
        timedOut = true;
        break;
      }
      known = got && typeof got.value === 'string' ? got.value : null;
    }
    const verdict = await isAppReport(r, { appId, platform: known, readText: reading ? readText : null });
    if (verdict.timedOut) {
      timedOut = true;
      break;
    }
    if (!verdict.match) continue;
    matched.push(r);
    if (r.process !== appId) reading = false;
  }
  if (matched.length > 0) return { crash: 'found', matched, timedOut };
  return unknown(timedOut);
}

// --- The reads after the stop -------------------------------------------------

function screenOf(value) {
  if (!value || typeof value !== 'object') return null;
  const width = Number(value.width);
  const height = Number(value.height);
  return width > 0 && height > 0 ? { width, height } : null;
}

// Every fact after a failure, each read bounded, in the order a reader needs
// them: the screen size, the app in front, the element list (only when the
// failing step read none) and the crash list, then any crash text the
// comparison needs. A missing method is an unread fact. Nothing is read after
// the first timeout, and the end crash list is not read at all when the start
// one was not (the verdict would be `unknown` either way). Never throws.
//
// With `readPlatform` (the agent's path), a platform that is not given is read
// through the bridge, bounded, and only when the crash comparison needs it
// (crashVerdict).
async function readAfterStop({
  bridge, platform, appId, start = null, needElements = false, limitMs = evidenceLimitMs(), readPlatform = false,
} = {}) {
  const out = { screen: null, app_in_front: null, elements: null, crash: 'unknown', matched: [], timedOut: false };
  const read = async (method, ...args) => {
    if (out.timedOut) return { unread: true };
    if (!bridge || typeof bridge[method] !== 'function') return { unread: true };
    const r = await boundedRead(() => bridge[method](...args), limitMs);
    if (r.timedOut) out.timedOut = true;
    return r;
  };
  try {
    const size = await read('getScreenSize');
    if ('value' in size) out.screen = screenOf(size.value);

    const front = await read('getForegroundApp');
    if ('value' in front && typeof front.value === 'string') out.app_in_front = front.value;

    if (needElements) {
      // The bridge's retry of a broken read (#637) stops at the same limit
      // this read does, on the bridge's clock.
      const list = await read('listElements', { deadline: Date.now() + limitMs });
      if ('value' in list && Array.isArray(list.value)) out.elements = list.value;
    }

    if (Array.isArray(start)) {
      const crashes = await read('listCrashes');
      const end = 'value' in crashes ? normalizeCrashes(crashes.value) : null;
      if (end && !out.timedOut) {
        const verdict = await crashVerdict({
          start,
          end,
          appId,
          platform: readPlatform && platform == null ? () => read('getPlatform') : platform,
          readText: (id) => read('getCrash', id),
        });
        out.crash = verdict.crash;
        out.matched = verdict.matched;
        if (verdict.timedOut) out.timedOut = true;
      }
    }
  } catch (_) {
    // Total by construction: evidence must never turn a failure into another.
  }
  return out;
}

// --- Storing the facts --------------------------------------------------------

// The root facts of a failure: what readAfterStop read, or nothing read
// (`read` null: no read was made, after an engine timeout), with the app the
// scenario expects.
function rootFacts(read, appExpected) {
  return {
    screen: read ? read.screen : null,
    app_in_front: read ? read.app_in_front : null,
    app_expected: appExpected ?? null,
    crash: read ? read.crash : 'unknown',
  };
}

// Store the facts of a failure: one recordFailureEvidence per entry, each with
// the same root facts, then each matched crash report that has an id added to
// `crashes` (an id-less one made `crash` read `found` but has nothing to name
// it by). The one write sequence of both paths. Returns the evidence as the
// store holds it after the last entry, or null when there was no entry.
function storeEvidence({ store, root, entries, matched = [] }) {
  let held = null;
  for (const entry of entries) held = store.recordFailureEvidence({ root, entry });
  for (const r of matched) {
    if (typeof r.id === 'string' && r.id !== '') {
      store.addCrash({ crash_id: r.id, process: r.process, timestamp: r.timestamp, step_id: null });
    }
  }
  return held;
}

// The crash list at the start of a run, or null when it could not be read.
async function readCrashBaseline({ bridge, limitMs = evidenceLimitMs() } = {}) {
  if (!bridge || typeof bridge.listCrashes !== 'function') return null;
  const r = await boundedRead(() => bridge.listCrashes(), limitMs);
  return 'value' in r ? normalizeCrashes(r.value) : null;
}

module.exports = {
  MAX_EVIDENCE_ELEMENTS,
  watchReads,
  noteStepEvidence,
  stepEvidenceOf,
  targetState,
  evidenceElements,
  failureEntry,
  evidenceLimitMs,
  boundedRead,
  isAppReport,
  crashVerdict,
  readAfterStop,
  readCrashBaseline,
  rootFacts,
  storeEvidence,
};
