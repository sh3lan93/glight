---
title: "Upgrade to 3.0"
description: "Move a Greenlight 2.x project to 3.0 in three steps: drop --mode from setup scripts, unset the config keys glight doctor lists, and re-run glight init."
---

# Upgrade to 3.0

3.0 removes the workspace mode. A 2.x workspace was either `platform-aware` or `platform-agnostic`; a 3.0 workspace has one behaviour, the one `platform-agnostic` had. Gestures are recorded as the semantic actions (`press_back`, `dismiss_keyboard`, `grant_permission`, `deny_permission`, `clear_text`), and `glight guide` emits one guide per topic.

## What changed

| Removed | What happens now |
|---|---|
| `glight setup --mode` | Fails with `error.kind: "invalid_input"` (exit `3`) and a hint that says to drop the flag |
| `mode` in `config.json` | Ignored. The config still validates |
| `platform`, `build_command`, `automation_extras`, `knowledge.build_command` and `knowledge.automation_extras` in `config.json` | Ignored. The config still validates. Set `platform_details` where you relied on `platform` |
| `data.mode` and `data.mode_changed` in the `glight setup` envelope | Gone |
| `executor.mode` in result files | No longer written. 2.x results that have it still validate, and the HTML report renders them |

These went without a 2.x deprecation release. The [Stability Promise](../reference/stability.md#workspace-mode-was-removed-in-30) says why.

Your scenarios, subscenarios, results and the `.glight/` layout need no change. Every 2.x scenario is valid in 3.0.

## The three steps

### 1. Drop `--mode` from scripts and CI

Search your scripts, CI workflows and Dockerfiles for `glight setup --mode` and remove the flag:

```bash
glight setup        # was: glight setup --mode agnostic
```

Until you do, that command fails with exit `3`.

### 2. Unset the config keys `glight doctor` lists

```bash
glight doctor
```

The `stale_config_keys` check in `data.checks[]` has `status: "warn"` and lists in `found` every key this version no longer reads. Remove each one:

```bash
glight config unset mode
glight config unset knowledge.build_command
```

Doctor stays `ok` while the keys are there, and the keys are ignored meanwhile, so this step only tidies the config. Run `glight doctor` again: the check reads `pass` when none are left.

### 3. Re-run `glight init`

The skills, rules and slash commands `glight init` installed for your agents carry the 2.x execute invariants, which mentioned the mode. They are stale until you refresh them:

```bash
glight init --agent <host>     # or: glight init --agent all
```

`glight doctor` reports out-of-date host files: their agents appear in `data.stale` and the hint names the `glight init` command to run.

Since 3.2.0, `glight init` also creates the `.glight/` workspace. In a project that already has one, it leaves `config.json` as it is and reports what it checked in `data.workspace`.

## Related

- [Stability Promise: workspace mode was removed in 3.0](../reference/stability.md#workspace-mode-was-removed-in-30)
- [Upgrade to 2.0](upgrade-to-2.md)
- [Changelog](../changelog.md)
