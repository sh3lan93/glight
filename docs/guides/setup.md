---
title: "Setup Guide"
description: "How glight init and glight setup create the workspace, and how the optional setup workflow analyzes your project into config.json."
---

# Setup Guide

Setup has two halves, and you need neither as a separate step. The mechanical half creates the `.glight/` workspace and a starter `config.json`: `glight init` already does this, and `glight setup` is the scripted form for scripts and CI (the same workspace, without the agent files). The other half is the setup workflow (`glight guide setup`, or `/glight-setup` in Claude Code), an optional deep pass: your agent inspects the project, confirms what it finds with you, and persists project knowledge with `glight config set`. Skip it and the first generate run asks only for the app ID. This page covers the workspace step and the analysis. For the full install → init → device → generate → execute ladder, see [Quick Start](../getting-started/quick-start.md).

## At a glance

Run once per mobile project:

```bash
npm i -g glight-cli
cd /path/to/your/mobile-app
glight init --agent claude      # or: cursor | gemini | copilot | agents | all
glight devices                  # confirm a device is reachable
```

`init` wires the CLI into your agent and creates the workspace; it is covered in the [installation guide](../getting-started/installation.md). The scripted `glight setup` and the optional project analysis are below.

---

## Scaffold the workspace with `glight setup`

`glight init` already created this workspace, and reports it in `data.workspace`. `glight setup` is the same step on its own, without the agent files: use it in scripts and CI, or to restore missing workspace folders. It is a CLI verb (not an interactive wizard), mechanical and idempotent — it creates the workspace tree and a starter config, and re-running never clobbers existing config fields:

```bash
glight setup
```

This creates:

```
.glight/
├── scenarios/      # generated test JSON files
├── screenshots/    # reference + execution screenshots
├── results/        # execution result reports (git-ignored)
├── memory/         # cross-session memory (run-history, app-knowledge, preferences)
└── config.json     # project configuration (starter skeleton)
```

Alongside `scenarios/`, `screenshots/`, and `results/`, setup also scaffolds a `memory/` subdirectory. This is where `glight` keeps cross-session memory so your agent gets smarter about *this* app over time — run history auto-harvested on `result finalize`, plus agent-authored app-knowledge and preferences.

Setup also writes `.glight/.gitignore`. It ignores `results/` and `memory/run-history.md`, which hold values read off the app's screen, along with session state, logs and run screenshots; `scenarios/`, `config.json`, the reference screenshots and the other memory files stay tracked.

The starter `config.json` written on first run:

```json
{
  "project_name": null,
  "environments": [],
  "default_environment": null,
  "telemetry": {
    "enabled": false
  }
}
```

`telemetry.enabled` is written as a visible `false`: telemetry stays off until you run `glight telemetry enable`. The verb takes no flags. Its envelope lists what it made in `data.created` and any `.gitignore` it brought up to date in `data.upgraded`, reports the telemetry decision in `data.telemetry`, and points to the next step in `data.next`: generating a first scenario with your agent, with `glight guide setup` named as the optional full project analysis.

Upgrading from 2.x? See [Upgrade to 3.0](upgrade-to-3.md).

---

## Analyze the project into `config.json` (optional)

Scaffolding is the mechanical half. The optional deep pass is **project analysis**: your agent inspects the codebase, infers each fact, confirms anything uncertain with you, and persists every finding with `glight config set <key> <value>`. Read a value back with `glight config get <key>`.

You can skip it: the first generate run asks for the app ID, and offers at the end to save what it learned. Run the analysis when you want the full context in place before the first test. In Claude Code this runs as `/glight-setup`; with any agent you can drive it directly:

```bash
glight guide setup
```

The agent works through the following analysis, persisting each result to `config.json`:

### Framework detection

The agent inspects project files (honoring `.gitignore`) to determine the framework the app is built with — `flutter`, `react-native`, `compose-multiplatform`, `kotlin-multiplatform` or `native` — confirms it with you, and persists it:

```bash
glight config set framework <framework>
```

The value is a free string: a framework not on that list is stored as you name it.

### Environment discovery

It scans build configuration for named environments (Gradle `productFlavors` × `buildTypes`, Xcode schemes/configs, Flutter flavors / `--dart-define`, React Native `.env*` files), deduplicates, and persists a comma-separated list:

```bash
glight config set environments <env1,env2,...>
```

> List keys (`environments`, `protected_directories`, `business_critical_paths`) accept either a comma-separated value or a JSON array; both are stored as a JSON list. Run `glight schema config` to see the declared type of every key.

### App package inference

It reads the application identifier from build files and persists it per platform:

```bash
glight config set android_package <id>     # e.g. com.example.myapp
glight config set ios_bundle_id <id>       # e.g. com.example.MyApp
```

### Device engine

`engine` selects the robot mobile-mcp drives the device with: `mobilecli` (the default) or `legacy` (adb/uiautomator on Android, go-ios/WDA on real iOS devices; iOS simulators always use `mobilecli`). Keep the default unless the element list is wrong on an Android device: with the app on a screen that has a text field or tabs, run `glight elements`, and set `legacy` only if it misses the label of a text field you can see or lists content from a tab that is not showing. Flutter on Android is the confirmed case ([#251](https://github.com/sh3lan93/glight/issues/251)); the framework alone is not a reason to switch. `legacy` hides the hidden-tab content on every Android version tested, but recovers text-field labels only from Android 16 / API 36; not on API 35 or older (measured on API 33, 34 and 35).

```bash
glight config set engine legacy
```

If `glight elements` looks no better afterwards, switch back with `glight config set engine mobilecli`. Switching clears the pinned device (the engines name Android emulators differently — re-select with `glight devices use <id>`), and the next device verb restarts the session on the new engine. An exported `MOBILEMCP_LEGACY_ROBOT` overrides the key. See [TROUBLESHOOTING.md](https://github.com/sh3lan93/glight/blob/main/TROUBLESHOOTING.md) for the Android `DeviceServer` cleanup the hint mentions.

### Replay timings (optional)

The `glight run` replayer reads an optional `run` block from `config.json`. Every key is optional, none is written by `glight setup`, and an absent key keeps its default:

| Key | Default | What it sets |
|---|---|---|
| `run.poll_ms` | `1500` | Milliseconds between looks at the screen while a step waits |
| `run.default_timeout_ms` | `30000` | How long a wait step waits when its `wait_config` names no timeout |
| `run.scroll_max_swipes` | `10` | Most swipes a `scroll_to_element` step makes before it fails |
| `run.loading_indicator_labels` | none | On-screen labels that mean something is still loading; `wait_for_loading_complete` waits for them to disappear |
| `run.auto_reach` | `false` | When `true`, a `tap`, `long_press`, `double_tap`, `capture_value` or `wait_for_element` step whose target is not on screen waits for it, then scrolls up or down to it, and acts only on the one element whose whole text or label is the target; each use is reported as a `reached` adjustment |
| `run.reach_wait_ms` | `5000` | How long such a step waits before it scrolls; a step's `wait_config.timeout_ms` wins, `0` scrolls at once, `--timeout-ms` caps it, and it does nothing while `run.auto_reach` is off |

```json
{ "run": { "default_timeout_ms": 15000, "loading_indicator_labels": ["Loading", "Please wait"] } }
```

`glight run --timeout-ms <ms>` caps how long any one step waits, whatever the config or the step says.

#### Reaching an element that is off screen

By default `glight run` acts only on what is on screen: a step whose target sits below the fold fails. To let the run wait for such a target and scroll to it, turn the setting on:

```bash
glight config set run.auto_reach true
```

**Where it applies.** Only to `tap`, `long_press`, `double_tap`, `capture_value` and `wait_for_element` steps, subscenario steps included. It never applies to assertions, conditions, `wait_for_element_gone` or any other action, nor to a step marked `optional: true` or `on_failure: "skip"`, nor to any step inside a subscenario call marked that way. A step with a `retry_policy` uses it only on its last attempt.

**What it does.** A target already on screen at the step's first look is handled exactly as with the setting off. Otherwise:

- When the target is listed above or below the screen, the run scrolls towards it at once.
- When it is not listed at all, the run waits for it to appear, then scrolls down the page.
- It scrolls only up or down, never sideways, and it never closes the keyboard or a popup to get there.
- Each scroll is one slow stroke of 40% of the screen height, so no part of the page is skipped between two looks, and after it the run reads the screen again until the page stops moving, at most five more times. A target the engine lists as cut off at the top or bottom edge gets a shorter stroke. A `scroll_to_element` step swipes farther and faster, and on iOS with the `mobilecli` engine it can carry the page past a target ([#645](https://github.com/sh3lan93/glight/issues/645)).
- It stops when the target is reached, when a swipe no longer changes the screen, or after `run.scroll_max_swipes` swipes. Then the step fails, and its message says what was tried and why it stopped.

**What it costs.** Each stroke is followed by reads a quarter of a second apart, until two agree or five more reads were made, and a target it reaches is read once more, `run.poll_ms` later, to see that it has stopped. On an Android emulator with `run.reach_wait_ms` at `0`, a tap whose target was one stroke down took 5.7 to 6.3 s in all, and a tap that failed after three strokes at the end of the page took 13.8 s. A screen that never stops changing, such as one with a clock or an animation, adds the five extra reads to every stroke.

**How long it waits.** The step's own `wait_config.timeout_ms` when it has one, else `run.reach_wait_ms`, else 5000 ms. `0` scrolls at once, and `glight run --timeout-ms` caps the wait. A `wait_for_element` step first waits its own time (its `wait_config.timeout_ms`, else `run.default_timeout_ms`) and then scrolls without waiting again. `run.reach_wait_ms` does nothing while `run.auto_reach` is off.

**Which element counts as reached.** The run may change how it gets to an element, never which element it acts on, so the rules after a wait or a scroll are strict:

- The element's whole text or label equals the target, ignoring case and spaces at either end. `Save` does not reach `Saved addresses`.
- It is the only such element. A match that lies inside another match counts as the same element (a button and the text in it, for example).
- It is fully on screen, not just partly.
- It has stopped moving: two looks in a row list it at the same place.

A target that is larger than the screen, or whose name is listed more than once, fails the step at once, without scrolling.

A step with both `target` and `target_pattern` must meet both: the whole text equals the target and the pattern matches it. So a pattern that adds text to the target, such as `target: "Total"` with `target_pattern: "\\$\\d+"`, is never reached. Use a pattern alone, or an explicit `scroll_to_element` step before it. A target that is only part of a longer label needs a `scroll_to_element` step too.

**What the result says.** Each time the run reaches an element it records a `reached` [adjustment](../reference/result-schema.md#adjustments-array-items) on the step, with `swipes` (how many swipes it made) and `waited_ms` (how long it waited). The run still passes with the same exit code. When the setting is off, a failed run's hint can name the `glight config set run.auto_reach true` command. It does when a failed step's target was listed off screen. It also does, naming the step, when the target was not listed at all (an engine may list only what is on the screen) and the step is one of the actions above that the scenario does not let fail, unless the app crashed or another app was in front. It never does for an assertion.

### Results retention (optional)

Every run leaves a result file in `.glight/results/` and its screenshots under `.glight/screenshots/`, and by default Greenlight keeps all of them. To keep only the newest runs of each scenario, set `retention.runs_per_scenario`:

```bash
glight config set retention.runs_per_scenario 20
```

With the key set, every `glight run` and `glight result finalize` keeps the newest 20 finalized runs of each scenario (newest by the start time in the run id, `run_YYYYMMDD_HHMMSS` in UTC, or by the result file's time for a run id in another form) and removes the older ones: the result file, the run's screenshots, its failure captures and `results/<run_id>/`. The run being finalized is never removed, and neither are runs still in progress, reference screenshots (`screenshots/reference/`) or `glight assert` captures. `glight setup` does not write the key. To prune by hand, or to see what would go first, use [`glight result prune`](../reference/cli-verbs.md#author-verify-verbs) (`--dry-run` lists without removing).

### Project knowledge

The agent infers and persists the deeper context that makes generated tests fit this project:

| Key | What it captures |
|---|---|
| `project_name` | App / project name |
| `platform_details` | e.g. `Android (minSdk 24, targetSdk 34)` |
| `build_system` | e.g. `Gradle (AGP)`, `Xcode`, `Flutter CLI + Gradle + Xcode` |
| `architecture` | e.g. `MVVM with Clean Architecture`, `BLoC` |
| `business_domain` | One-sentence description of what the app does |
| `business_critical_paths` | Most important user flows (login, checkout, …) |
| `loading_indicators` | Progress/spinner/shimmer/skeleton patterns to wait on |
| `protected_directories` | Source dirs the tooling must never modify |

Each is persisted with `glight config set <key> <value>` (comma-separated values for list keys), which are stored as JSON lists, confirming uncertain values with you first.

### Confirm the config

When analysis is done, the agent reads each value back with `glight config get <key>` and presents a summary. The workspace is now configured: `glight guide generate` and `glight guide execute` read these values to drive authoring and execution.

---

## Configuration File (config.json)

After analysis, `.glight/config.json` looks something like:

```json
{
  "project_name": "MyShoppingApp",
  "framework": "native",
  "android_package": "com.example.myapp",
  "environments": ["debug", "release", "staging"],
  "default_environment": "staging",
  "platform_details": "Android (minSdk 24, targetSdk 34)",
  "architecture": "MVVM with Clean Architecture",
  "build_system": "Gradle (AGP)",
  "business_domain": "E-commerce mobile shopping app with checkout flow",
  "business_critical_paths": ["onboarding", "login", "checkout", "payment"],
  "loading_indicators": ["CircularProgressIndicator", "ShimmerEffect"],
  "protected_directories": ["app/src/", "lib/"],
  "telemetry": { "enabled": false }
}
```

Read or update any field directly:

```bash
glight config get project_name
glight config set default_environment staging
```

---

## Troubleshooting

### Framework detection inconclusive

**Problem:** The agent can't determine your project's framework.

**Solution:** Confirm you're in the project root and that framework-distinctive files exist (e.g. `pubspec.yaml` for Flutter, `build.gradle` for Android). Then set it explicitly: `glight config set framework <framework>`.

### Package ID not found

**Problem:** The agent can't extract your app's bundle ID / package name.

**Solution:** Set it manually — `glight config set android_package com.example.myapp` (Android, from `applicationId`) or `glight config set ios_bundle_id com.example.MyApp` (iOS, from `PRODUCT_BUNDLE_IDENTIFIER` / `CFBundleIdentifier`).

### Re-running setup

`glight setup` and `glight init` are idempotent — re-run either any time. It never rewrites an existing `config.json`, ensures the workspace directories exist, and upgrades a `.gitignore` you never edited.

---

## After Setup

Once setup and analysis are complete:

1. **Review configuration**: `.glight/config.json`
2. **Generate your first test**: follow the [Generate Guide](generate.md)

For the complete install-to-result walkthrough, use [Quick Start](../getting-started/quick-start.md).

---

## See Also

- [Quick Start](../getting-started/quick-start.md) — The canonical end-to-end walkthrough
- [Installation](../getting-started/installation.md) — Installing `glight` and wiring it into an agent
- [Generate Guide](generate.md) — Next step after setup
- [Architecture Overview](../concepts/architecture.md) — How setup fits in the overall system
- [FAQ: Setup Issues](../faq.md#setup-installation)
