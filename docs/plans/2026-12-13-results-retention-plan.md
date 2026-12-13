# #537 — Retention for `.glight/results/` and per-run screenshots (plan)

Refs #534. Closes #537 only. Base: main @ 9736b6f6 (2.2.0).

## What exists today

- `pruneRunTraces` (`src/observe/trace.js:171`) keeps the 20 newest `run-*.ndjson` by mtime, excludes the run being finalized, goes through safe-fs (#347), is best-effort (returns a count, never throws). Its one caller is `finalizeRun` (`src/cli.js:934`), shared by `glight run` and `glight result finalize`.
- A run's files, as written today:
  1. `results/<runId>.json` — in progress carries `_in_progress: true`; finalized has `scenario_id`.
  2. `screenshots/<scenario_id>/<runId>/` — `glight run` step shots and `screenshot_match` actual/diff (`src/run/screenshots.js:96`, `src/run/step.js:68`).
  3. `screenshots/<runId>/` — failure captures (`src/observe/failure-capture.js:83`).
  4. `results/<runId>/screenshots/` — agent-directed captures the execute guide teaches.
  - Not a run's: `screenshots/reference/**` (baselines), `screenshots/assert/<id>/` (one-shot `glight assert`, no run id), reports written by `suite --junit/--html` (user-chosen paths), `memory/run-history.md`.
- safe-fs already has `removeWorkspaceFile` and `removeProjectDirIfEmpty` (unlink/rmdir never follow a link).

## Open decisions (recommendation first)

| # | Decision | Recommendation | Alternatives |
|---|---|---|---|
| D1 | What one run's artifacts are | Items 1–4 above. Never `screenshots/reference/`, `screenshots/assert/`, reports, run-history. | Also prune `screenshots/assert/` (keep newest N): has no run/scenario, so it would need its own rule — leave for a follow-up. |
| D2 | Automatic at end of run, and default | **Opt-in.** Finalize prunes only when the config key is set; absent = keep everything (today's behaviour, so a minor bump, no silent deletion of user files). | Default on (e.g. keep 20/scenario): bounds disk for everyone but deletes files users may rely on after an upgrade — a behaviour change. |
| D3 | Config key and unit | `retention.runs_per_scenario`: integer ≥ 1, newest N finalized runs **per scenario**, ordered by result-file mtime (same ordering as traces). New top-level `retention` object in `config_schema.json`, no `default` (absent = off). | Total N across scenarios (a busy scenario evicts a rare one's only result); age in days (needs a clock rule and clock-skew handling, no reuse of the trace logic). Under the existing `run` block (but `result finalize` uses it too, not only `glight run`). |
| D4 | One-shot verb | Add `glight result prune [--keep <n>] [--scenario <id>] [--dry-run]`. `--keep` defaults to `retention.runs_per_scenario`; with neither → `invalid_input` (exit 3) with a hint. Envelope `data: { dry_run, keep, removed: [{ run_id, scenario_id, paths: [...] }], kept }`. Requires a workspace. | Verb only (no auto); auto only (no verb). |
| D5 | Safety rules | Only finalized results (no `_in_progress`, parses, `scenario_id` and `run_id` are single path segments and `run_id` matches the file name); the run being finalized is always excluded; never a run id `reference` or `assert`; every delete through safe-fs (a symlink anywhere is refused, nothing deleted); best-effort at finalize (never fails it); the verb reports refusals in its envelope. | — |
| D6 | Finalize envelope | Unchanged. Auto-prune is silent like the trace prune; a refusal becomes a hint. | Add `data.pruned` (additive, but widens a frozen-ish surface for little value). |
| D7 | Trace retention | Unchanged (fixed 20); not wired to the new key. | Make traces follow the key too. |
| D8 | Version | 2.3.0 (minor: new verb + new key). | — |

## Design

- **One retention core, two users (no second copy).** Extract the "list, sort newest-first by mtime, exclude `except`, drop beyond `keep`, best-effort" loop out of `pruneRunTraces` into `src/observe/retention.js` → `selectStale(entries, { keep, except })` + the walk. `pruneRunTraces` keeps its signature and behaviour (its tests stay green unchanged) and calls the core. Results retention (`src/result/retention.js`) groups finalized results by `scenario_id` and calls the same core per group.
- **Artifact paths from the existing builders**, not re-spelled: export `runScreenshotDir(projectRoot, scenarioId, runId)` from `src/run/screenshots.js` (used by `runArtifacts` and `step.js`), `failureShotDir` from `failure-capture.js`, `resultFile` / a new `resultArtifactsDir` from `store.js`.
- **Directory removal**: a small `removeWorkspaceTree` in safe-fs built on the existing `removeWorkspaceFile` / `removeProjectDirIfEmpty` (lstat, refuse links, files then dirs bottom-up).
- `finalizeRun` calls `pruneResults(projectRoot, { keep, except: runId })` right after `pruneRunTraces` when the key is set.
- `glight result prune` registered in `src/cli.js` under `result`, handler `handleResultPrune`, same envelope/exit rules as the other `result` verbs.

## Files

- `src/observe/retention.js` (new core), `src/observe/trace.js` (uses it)
- `src/result/retention.js` (new: grouping, artifact paths, dry-run plan, delete)
- `src/workspace/safe-fs.js` (`removeWorkspaceTree`)
- `src/run/screenshots.js`, `src/run/step.js`, `src/observe/failure-capture.js`, `src/result/store.js` (export path builders, reuse them)
- `src/schemas/config_schema.json` (`retention.runs_per_scenario`)
- `src/cli.js` (finalize hook, `result prune` verb)
- Docs: `docs/reference/cli-verbs.md`, config reference / workspace layout docs, `docs/reference/stability.md` if it lists verbs/keys, CHANGELOG, `README` only if it lists verbs. Guide prose: a one-line mention in the execute guides (both variants) only if the lint/docs guards ask for it.
- `package.json` / lockfile → 2.3.0, CHANGELOG `[2.3.0]`.

## Tests (TDD, per task)

1. Retention core: keeps newest N, excludes `except`, keep=1, empty dir, stat race, unlink race. `pruneRunTraces` existing tests unchanged and green.
2. Results retention: per-scenario grouping; in-progress never touched; current run never touched; malformed JSON / unsafe ids skipped; deletes 1–4 for each stale run; never touches `screenshots/reference/` or `screenshots/assert/` (fixture with both present, asserted byte-identical after); symlinked `results/` or artifact dir → nothing deleted outside the workspace; dry-run deletes nothing and lists the same set.
3. Config: key validates (≥1 integer), `config set retention.runs_per_scenario 0` rejected, absent → no auto-prune (finalize with 30 results deletes nothing).
4. Finalize: key set → older runs pruned after `result finalize` and after `glight run`; a prune failure leaves finalize `ok`.
5. Verb: envelope shape, `--keep` vs config precedence, neither → `invalid_input` exit 3, `--scenario` filter, `--dry-run`, no workspace → `environment`.
6. Lint/guards: whatever the verb registry/docs guards require (cli-verbs doc coverage, stability). Each new guard/test seen red by mutation before green.

## Verification

`npm test`, `npm run lint`, `npm run lint:guides`, `./scripts/pack-smoke.sh`; output pasted into the PR.
