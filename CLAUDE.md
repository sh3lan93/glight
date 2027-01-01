# CLAUDE.md

Developer guide for maintaining the `glight` CLI. User-facing docs live in `README.md` and the MkDocs site under `docs/` (deployed to GitHub Pages by `.github/workflows/docs.yml`); debugging recipes live in `TROUBLESHOOTING.md`.

## What this is

Greenlight is a **host-agnostic `glight` CLI** for AI-driven mobile QA automation. Any AI agent drives a device through `glight` verbs (which wrap mobile-mcp); reasoning is pulled on demand via `glight guide`.

**Status: published.** The package is `glight-cli` on npm from 2.0. It was first published as `mobile-automator` — first release **v0.23.8** (2026-08-30) — and every 0.x and 1.x release stays under that name; the current version is `package.json`'s `version` (`npm view glight-cli dist-tags` for what the registry serves — not restated here, because a hand-written "latest" goes stale on the next merge). `npm i -g glight-cli` and `npx glight-cli <verb>` both work for every graduated release from 2.0 (rc versions are tagged, never published). Publishing is automatic: merge a version bump to `main` and the pipeline tags, releases, and publishes (see [Releasing & version handling](#releasing--version-handling)). From 1.0, releases follow semver over the surfaces in `docs/reference/stability.md`. User-facing docs (`README.md`, `docs/`) teach `npm i -g glight-cli`; source install (`git clone` + `npm link`) is kept only as the path for unreleased changes and contributors.

## One behaviour

Since 3.0 a workspace has no mode: the `mode` config key, the setup option that chose it and the result's `executor.mode` were removed (PRD [#546](https://github.com/sh3lan93/glight/issues/546)), and so was the 2.x split between two guide variants per topic. Scenarios always use the semantic actions for OS gestures, resolved to per-platform mechanics at replay time: `press_back`, `dismiss_keyboard`, `grant_permission`, `deny_permission`, `clear_text`. Scenario schema 2.1 is additive over 2.0 (it adds the semantic actions); `tests/lint/schema-additive.test.js` enforces that. Each guide topic is one file, `src/guide/content/<topic>.md`. A 2.x config that still has `mode` or the other removed keys keeps working; `glight doctor`'s `stale_config_keys` check names them.

## Drift guards

Two catalogs are the source of truth for whether a capability reaches the device / the result file: `src/device/action-catalog.js` and `src/result/capability-catalog.js`; lint tests in `tests/lint/` fail the build when a capability loses its CLI reach. Details of every guard live in `tests/lint/CLAUDE.md` (loads when you work there).

`glight run` (`src/run/`) replays a scenario in-process through the same `DeviceBridge` and `ResultStore` as the one-shot verbs; `tests/lint/run-action-coverage.test.js` fails when a catalog action that can execute has no runner handler.

When you add an action or a result field, add its catalog entry in the same change. Do not hand-restate these counts in prose; derive them.

The 1.0 stability promise is `docs/reference/stability.md`: what is frozen, the one breaking-change rule, the deprecation path and the guard behind each surface. A change to a frozen surface that the guards reject is a major, not a baseline edit.

## Placeholder contract

Guide content in `src/guide/content/<topic>.md` carries `{{placeholder}}` tokens filled by `src/guide/placeholders.js` (`interpolate`) from `.glight/config.json` at emit time. Unset placeholders render per slot kind rather than emitting a bare token, and the emitted output is guarded so nothing `{{`-shaped survives (#143). Lint guards in `tests/lint/` enforce: no surviving `{{placeholders}}`, no leaked `mobile_*` tool names, no guide names an OS, skill invariants stay placeholder-free, and skill frontmatter stays valid.

## Locked invariants — non-negotiable, all work

These were locked by PRD #69 and outlive it. Any change that breaks one is wrong regardless of what it fixes.

- **Platform-agnostic selectors.** Never use `resource-id` or OS-specific element IDs.
- **Uniform envelope.** Every verb emits `{ok,data,error,hint,schema_version}`; `--human` is opt-in only.
- **One-shot verbs only.** Every verb, including batch `glight run <scenario>`, starts, finishes and exits in a single invocation with one envelope. There is no interactive co-routine: no verb waits for the agent mid-run, and the agent never drives a step *through* `run`; it picks up where `run` stopped (`incomplete`) with the ordinary one-shot verbs.
- **Reasoning is pulled, never ambient.** Delivered via `glight guide <topic>` at explicit invocation, never an always-loaded skill.
- **The device is driven only through `glight` verbs** (which wrap mobile-mcp). Never call mobile-mcp tools directly.
- **Backwards compatibility.** Preserve the `.glight/` workspace layout, scenario schema 2.0/2.1, and the result schema — existing data must keep working.

There is also a **three-layer model** worth keeping straight: (1) the CLI contract, (2) the per-host invocation surface (slash commands, rules, skills — host-specific, e.g. `$ARGUMENTS` is Claude-only), (3) the guide prose. Never put a contract in layer 2.

## Milestone workflow

| Milestone | PRD / gate | Branch prefix | State |
|---|---|---|---|
| `scenario-repair` | PRD [#615](https://github.com/sh3lan93/glight/issues/615), slices #616–#622 | `scenario-repair/<issue-number>-<short-slug>` | **open** |

Closed milestones are on GitHub (`gh api 'repos/sh3lan93/glight/milestones?state=closed'`), with their plans in `docs/plans/`. Two things outlive them: `sample-app/` stays as the E2E fixture, and the Notesnook case-study workflow stays pinned to 2.x.

**Picking the next issue in a milestone.** Milestones with a pick order (today: `scenario-repair`) track it in [Project #4](https://github.com/users/sh3lan93/projects/4). Take the milestone issue with Status `Ready`, no open "blocked by" issue (GitHub's native issue dependencies), and the lowest `Order`, and set it to `In progress` before step 1 below. When it merges, move to `Ready` every issue whose blockers are now all closed. Priority (`P0`/`P1`/`P2`) follows `Order`; never pick an `In progress` or `In review` item. The rule is also in the milestone's description.

When you pick up a milestone issue, follow these steps in order:

1. **Load full context first.** Fetch the issue **and** the PRD/gate issue its milestone's row names in the table above, together (`gh issue view <issue>` + `gh issue view <prd-or-gate>`), before doing anything. Issue bodies are deliberately thin; the PRD holds the locked decisions, the slice ladder, and cross-issue constraints. Never act on a slice issue alone.
2. **Isolate the workspace.** Before any edit, create a dedicated worktree on a new branch using the prefix above. Do not work directly in an existing checkout or on a shared branch. (Dispatched subagents start at the repo root, not the worktree — force `cd` into the worktree and verify before any commit.)
3. **Plan before code.** Produce a written implementation plan (file structure, deps, module interfaces, CI changes, test list) and surface it for explicit user approval. No implementation before the user confirms the plan.
4. **Implement via subagents (TDD for non-trivial work).** Dispatch implementation through subagents so the main agent's context stays lean. The main agent orchestrates and reviews; it does not hand-write the bulk of the work.
5. **Honor the locked invariants** above.
6. **Guide changes must pass the lint guards** (see Placeholder contract). Add or extend the lint tests alongside the change.
7. **Verify before claiming done.** Run the test suite and the lint guards and **show the output** before any success claim or PR.
8. **Self-check for the two recurring blockers before opening the PR, and state the result in it.** Reviews keep stopping PRs for these, so catch them first:
   - **A second copy.** For each new helper, parser, reader or path builder, search for an existing one and reuse it. Do not leave two implementations that must agree.
   - **A guard that cannot fail.** Mutate the code each new guard or test protects and watch it go red, then restore it. Green proves nothing until it has been seen red (#264: `if: false` on the `Test` job left its guard passing 61/61).
9. **Per-task commits; open a draft PR early** with a full description (what/why, test plan). Put `Closes #<issue>` on its own line with no intervening words; reference a PRD as `Refs #<prd>` — never `Closes` a PRD, which closes only when its last slice merges.

This workflow lives here (not in per-issue bodies) so it applies uniformly and survives issue edits.

## Adding a verb or guide topic

1. Register the verb handler in `src/cli.js`.
2. If it executes a scenario action, add the entry to `src/device/action-catalog.js`; if it writes a result field, add it to `src/result/capability-catalog.js`. The coverage lint tests derive from these.
3. For a new guide topic, add `src/guide/content/<topic>.md`.
4. Register the topic in `src/guide/emitter.js`, `src/mcp/prompts.js`, and `src/init/adapters.js`.
5. For a topic exposed as a skill, add `src/guide/content/<topic>.invariants.md` (placeholder-free, OS-free) and register the topic in `src/init/skill-meta.js` + `src/init/skill-renderer.js`.
6. Extend the lint guards in `tests/lint/`.

## Releasing & version handling

Merge to `main` with a bumped `package.json` `version` and the pipeline tags, releases and publishes automatically; the CI version-bump gate fails any PR touching `src/`, `bin/` or `package.json` without a bump. Single-PR bugfix: bump straight to graduated `vX.Y.Z`; multi-PR feature: `-rc.N` slices, graduate at the end. Full pipeline, ruleset and trusted-publishing notes: `.github/CLAUDE.md`.

## Local development

Standard scripts are in `package.json` (`npm test`, `npm run lint`, `npm run lint:guides`, `./scripts/pack-smoke.sh`); `node scripts/sync-branch.js` merges `origin/main` locally and settles changelog/version/lockfile conflicts without pushing. Real-device E2E: `GLIGHT_BIN=$(command -v glight) node sample-app/scripts/run-e2e.mjs` (see `sample-app/README.md`).

The mobile-mcp version is pinned in `package.json` (`@mobilenext/mobile-mcp`, 1.0.21, bundling mobilecli 1.0.25) and resolved from `node_modules` at runtime (see `src/device/mobile-mcp-client.js`). Bump the pin there if you need a newer engine, then run `npm run test:integration` — `mobile-mcp-contract.test.js` fails if the new engine's tool schemas no longer match what `DeviceBridge` sends. The session daemon keeps one mobile-mcp process alive and mobile-mcp caches its robot per device for that process's life, so after changing any `MOBILEMCP_*` env var run `glight session end` before the next verb. The same goes for `GLIGHT_TIMEOUT_SCALE` (`src/device/timeout-scale.js`), which stretches the engine's timeouts on a slow host: a daemon keeps the scale it started with, and `session status` reports `timeout_scale` vs `resolved_timeout_scale`. The `engine` config key needs no such step: the daemon handle records its engine, and the next device verb restarts a daemon running a stale one (`session status` reports `engine` vs `resolved_engine`).

Note: `jest.config` `testPathIgnorePatterns` must stay `<rootDir>`-anchored — an unanchored pattern makes `npm test` silently match zero tests inside a worktree checkout.

## Known rough edges

The upstream-dependent ones got exit plans under the 1.0 readiness gate ([#267](https://github.com/sh3lan93/glight/issues/267), closed); worth knowing before you debug something. `.github/upstream-watch.json` is the source of truth for which upstream issues a workaround here depends on, and a weekly workflow opens an issue when one closes (#405).

- Windows is unsupported by declaration — two deliberate enforcement layers (#165): `package.json` `os` (`darwin`, `linux`) refuses the install (npm's `EBADPLATFORM` carries no WSL2 hint — accepted, it is the only gate npm actually enforces), and `src/device/host-support.js` fails device/session verbs with a rich `environment` envelope for what slips past (`--force`, `npm link`). Device-free verbs already installed on a forced Windows machine keep working; real support would need named pipes plus replacements for `ps`, process-group kill and signals.
- Device-engine problems (the iOS on-device agent, missing Flutter labels, `DeviceServer` holding UiAutomation, empty iOS crash lists) are in `.claude/rules/device-engine.md`. Read it before debugging a device failure.
- A 1.x project is not read (#483). Discovery (`src/workspace/discover.js`) has a `previous` outcome: it finds `.mobile-automator/config.json` and no `.glight/`, and every `requireWorkspace` verb, and `setup`, then fail `environment` with a hint naming `glight migrate` and the old daemon (`pkill -f mauto-session-daemon`, which 2.0 cannot identify). `glight migrate` (`src/migrate/`) renames the folder, copies the telemetry consent entry and replaces the 1.x host files; it only reports `.gitignore` lines and `MAUTO_*` variables. `glight doctor` stays `ok` in such a project and warns through `data.checks[]` (`previous_workspace`, `previous_host_files`, `previous_gitignore`, `previous_env_vars`; `src/migrate/leftovers.js`). The one old name still read is `MAUTO_TELEMETRY=0`, as an off-switch (`killSwitchName` in `src/observe/telemetry.js`). The 1.x names may be spelled only in `src/brand.js` (`PREVIOUS`), `src/workspace/`, `src/migrate/` and the docs that tell a user how to upgrade (`docs/guides/upgrade-to-2.md`, the stability page, the `migrate`/`doctor` reference, the changelog). Two 1.x names are frozen result-schema values and stay: `judge.by: "mauto"` and `executor.mauto_version`.

## Conventions

- The technical name is `glight` (command, `.glight/` workspace, `GLIGHT_*` variables, `glight-<topic>` host files); the npm package alone is `glight-cli`; the product is Greenlight in prose. Every one of these is built from `src/brand.js`, except the workspace folder's name, which `src/workspace/layout.js` holds.
- Workspace paths (`.glight/scenarios/`, etc.) are relative to the user's project root, not this repo. That root is discovered once, in `run()`, by `src/workspace/discover.js` (walk up to the nearest `.glight/config.json`, stop at `.git`); verbs that need a workspace are wrapped in `requireWorkspace` and fail `environment` when none is found (#188).
- CLAUDE.md is for humans maintaining the CLI.
