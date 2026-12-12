# #535: env-backed scenario secrets, redacted from results and traces

Refs #534 (parent). Closes #535 only. Branch `feat/535-env-secrets`. Version: next free minor at merge time (today 2.2.0; a single PR, so graduated, no rc).

## What the code does today (surveyed 2026-12-13)

- `${name}` reads only captured variables (`src/run/variables.js`); the one syntax copy is `VARIABLE_REFERENCE` in `src/scenario/variables.js`. `${env.X}` does not match it, so today it is typed as literal text.
- Substitution sites: step `value`/`target` (step.js:48, preconditions too), assertion string fields (assertions.js:92), a call's `with` values (tree.js:59).
- The result file never stores a step's value, but the substituted text reaches it through: `steps_executed[].error_message` (resolve.js TargetNotFoundError echoes the target; wait/scroll/gestures messages), `observations[].message` (gestures.js:28, step.js:134), `assertion_results[].expected` and `.message` (evaluator messages echo expected text), `captured_variables` (only if a captured screen value contains the secret).
- Everything else is derived from those: `glight run` `data.failures` + `--human`, JUnit/HTML (`src/result/reports/*`), `memory/run-history.md` (copies observation messages).
- Logs: glight's own run trace and verb events carry no values. **The engine does**: mobile-mcp logs `Invoking mobile_type_keys with args: {"text":"…"}` and `Typed text: …` to stderr, which lands in `.glight/.session/daemon.log` (0600, git-ignored, but persisted). Daemon `call.error` records `err.message` in `.logs/daemon.ndjson`.
- `glight type <text>` returns `{typed: <length>}` only; the text is in argv and in the engine log.
- `glight validate` does not check a root scenario's `${name}` reads at all (only a subscenario's).

## Design decisions (recommendation first)

**D1. Reference syntax.** `${env.NAME}`, `NAME` = `[A-Za-z_][A-Za-z0-9_]*` (POSIX env names). Readable in every field that reads `${name}` today (step `value`/`target`, preconditions, assertion string fields, call `with` values), defined next to `VARIABLE_REFERENCE` so validate and run share one copy. No declaration block and no schema change: the fields are already free strings, so `schema-additive` is untouched. *Alternative:* a declared `env: {NAME: {secret: true}}` block (more schema, more ceremony; rejected).

**D2. Missing / empty variable at run time.** Unset **or empty** fails the step fatally, like an unset `${name}` (new `UndefinedEnvError`, message names the variable, never a value). Empty counts as missing because a CI secret unavailable to a fork PR expands to `""`. *Alternative:* empty is a valid value.

**D3. What `glight validate` checks.** (a) Syntax: any `${env.` text that is not a well-formed reference is an error (scenario and subscenario, root scope included). (b) Presence: unset env names are listed in `data.env_missing` and do **not** fail validate, because validate runs in places that never hold the secrets (pre-commit, lint CI). *Alternative:* fail on missing, or a `--require-env` flag (could add later, additive).
Behaviour change to note: a scenario that today types the literal text `${env.X}` now reads the environment. Judged negligible; noted in the changelog.

**D4. What counts as secret.** Every value resolved from `${env.*}` during the run, with no opt-out. Redaction is **value-based**: the run collects each resolved env value and masks every occurrence of it in any string written out, so it follows the value through `with` into a subscenario's `${password}`, into a captured variable, or into an engine error message, without taint tracking. Short values are masked too (over-masking accepted; we do not set a minimum length). Replacement text: `***` (same as GitHub Actions). *Alternative:* `<env.NAME>`, which tells the reader which variable it was.

**D5. Where redaction applies.**
1. Result file: one deep redaction of every string in the document at the `ResultStore` write boundary (in-progress writes and finalize). This covers error_message, observations, assertion expected/message, captured_variables, and therefore JUnit/HTML, `result export` and `run-history.md`, which all read the stored document.
2. `glight run` envelope: `data.failures`, `error.message`, `hint` (and so `--human`), through the same redactor before emit.
3. Engine log (`daemon.log`): the engine's stderr goes through a line filter in glight that masks the `text` of `mobile_type_keys` and the `Typed text:` response, for **all** typed text (the daemon never learns which values are secret). A contract test pins the pinned engine's log lines so an engine bump that changes the format fails loudly.
4. Daemon `call.error` `message` in `daemon.ndjson`: dropped for `mobile_type_keys` calls (the engine error can echo the text).
Not redacted: `glight validate --expanded` (shows `${env.NAME}`, never a value); screenshots (pixels; a password field already masks on screen).
*Alternative for 3–4:* defer to a follow-up issue, since `.session/` and `.logs/` are git-ignored. I recommend doing them here: the issue names traces, and a 0600 local file is still a persisted plaintext secret.

**D6. Agent-driven authoring.** Add `glight type --env NAME`: types the value of env var `NAME`; mutually exclusive with `<text>`; same envelope (`{typed: <length>}`, plus `env: "NAME"`); unset/empty fails `usage` naming the variable. The agent never sees the secret, and records `${env.NAME}` in the scenario. `--secret <text>` is rejected: the literal is already in argv, the agent's context and shell history, so it hides nothing. The action-catalog `type` entry gains nothing (same primitive, same args); the flag is a new additive surface listed in `cli-verbs.md`.

**D7. Agent-driven execute.** The execute guide tells the agent: a step whose value is `${env.NAME}` is typed with `glight type --env NAME`; never resolve it yourself. `glight run` handles it in-process.

## File structure

| File | Change |
|---|---|
| `src/scenario/variables.js` | `ENV_REFERENCE`, `envReferences(text)`, `malformedEnvReferences(text)` beside `VARIABLE_REFERENCE` |
| `src/run/variables.js` | `substitute` resolves `${env.NAME}` from an injected env (ctx), records the value in `ctx.secrets`; `UndefinedEnvError` |
| `src/run/secrets.js` (new) | `makeRedactor(values)` → `redactString`, `redactDeep` (the one redactor) |
| `src/run/runner.js`, `tree.js`, `step.js` | thread `ctx.env` (default `process.env`) and `ctx.secrets`; `with` values via the same `substitute` |
| `src/result/store.js` | optional redactor applied once in the write path |
| `src/run/handle.js` / `summary.js` | redact envelope failures/error/hint |
| `src/scenario/references.js` + `src/cli.js` validate | syntax errors; `data.env_missing` |
| `src/device/mobile-mcp-client.js` / `session-log.js` | engine stderr through `src/device/engine-log-filter.js` (new) |
| `src/device/device-call.js` | no `message` on a failed `mobile_type_keys` |
| `src/cli.js` `type` | `--env NAME` |
| `src/guide/content/generate.{aware,agnostic}.md`, `execute.{aware,agnostic}.md` | env refs for credentials; `glight type --env` |
| `docs/guides/generate.md`, `docs/reference/schema.md`, `cli-verbs.md`, `result-schema.md` (redaction note), `CHANGELOG.md` | examples stop using literal passwords |
| `package.json` / lockfile | version bump |

No new dependency. No result-schema field (values are masked in place), so no capability-catalog entry; no new action, so no action-catalog entry.

## Tests (TDD, per task)

1. `tests/unit/scenario/variables.test.js`: ENV_REFERENCE matches/doesn't; malformed detection (`${env.}`, `${env.1X}`, `${env.A-B}` flagged; only text starting `${env.` is ours, so `${ENV.X}` stays literal).
2. `tests/unit/run/variables.test.js`: env resolution, unset → fatal, empty → fatal, value recorded in secrets, mixed `${name}` + `${env.X}`.
3. `tests/unit/run/secrets.test.js`: deep redaction of nested objects/arrays, multiple values, longest-first replacement, non-strings untouched, no-op with no secrets.
4. Runner integration (fake bridge): a failing `tap` on `${env.X}` target, an assertion `text_visible` with `${env.X}` expected, a `with` pass-through into a subscenario, a capture whose screen text contains the secret: result file, envelope, `--human`, JUnit, HTML and run-history contain no secret and contain `***`.
5. Validate: malformed ref fails; unset listed in `env_missing`, exit 0; existing fixtures still validate.
6. Engine log filter: unit test on the pinned engine's real log lines (fixture captured from `node_modules/@mobilenext/mobile-mcp/lib/server.js` format) + a contract test that reads the pinned engine source and fails if the `Invoking ${name} with args` / `Typed text:` shapes change.
7. `glight type --env`: types the value, envelope has no value, unset → usage error, both `<text>` and `--env` → usage error.
8. Lint: guide lint guards pass; a new guard that no guide/doc example puts a literal value in a step whose id/description mentions password (cheap regex over guide content and `docs/guides/generate.md`).
Each new guard/test is mutated to red once (e.g. remove the store redaction call) before commit.

## Out of scope

#537 (results retention). Redacting agent-supplied text in `result add-step/add-assertion` (the agent never holds the value when it uses `--env`). Masking screenshots.
