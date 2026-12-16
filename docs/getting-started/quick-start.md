---
title: "Quick Start"
description: "The canonical end-to-end walkthrough: install Greenlight, run glight init in your project, then generate and execute your first mobile test."
---

# Quick Start

Get Greenlight working with a real test scenario. In the [benchmark](../case-studies/benchmark.md), an agent following these steps went from `npm i -g glight-cli` to its first passing `glight run` in a median of 1.6 minutes, with the device booted and the app installed. This is the canonical end-to-end walkthrough — the other getting-started, guides, and setup pages link here instead of repeating it.

This quick start uses **Claude Code** as the example agent. For Cursor, swap `--agent claude` → `--agent cursor`. For any other agent, see [Using another agent](installation.md#using-another-agent).

## Prerequisites

- **Node.js** v22.12+ and npm
- Mobile project directory (Android, iOS, Flutter, React Native, KMP, or CMP)
- An AI coding agent (Claude Code, Cursor, Gemini CLI, GitHub Copilot, OpenAI Agents, or any MCP-capable agent)
- Connected device or simulator

## Step 1: Install `glight`

```bash
npm i -g glight-cli      # exposes `glight` globally
```

To run a verb without a global install, use `npx glight-cli <verb>`. For source installs and platform-specific prerequisites, see the [installation guide](installation.md).

## Step 2: Wire Greenlight into Your Project

```bash
cd /path/to/your/mobile-app
glight init                     # detects your agent; or: --agent claude | cursor | gemini | copilot | agents | all
```

With no `--agent`, `init` installs for every agent it detects: from the project's files (such as `CLAUDE.md` or `.cursor/`), and from the agent running the command. If it finds none, it fails and its hint gives the `--agent` command to run.

`init` installs native Agent Skills into your host's skills directory and writes the agent command files + MCP server entry (`.claude/commands/` + `.mcp.json` for Claude Code; `.cursor/` for Cursor). It also creates the `.glight/` workspace with a starter config, and reports it in `data.workspace`. Re-running `init` is safe: it never rewrites an existing `config.json`.

One scenario runs on Android and iOS: OS gestures such as going back or dismissing the keyboard are recorded as semantic actions and resolved per platform at replay time.

`glight setup` creates the same workspace without the agent files. Use it in scripts and CI; you do not need it here.

### What Gets Created

```
.glight/
├── config.json              # environments, project config
├── scenarios/               # test scenario files (JSON, schema 2.1)
├── screenshots/             # reference screenshots
└── results/                 # test execution results
```

Read any config value with `glight config get <key>`.

## Step 3: Check Your Device Is Visible

Before generating a test, confirm `glight` can see a device:

```bash
glight devices                 # lists connected devices and emulators/simulators
```

If more than one device is listed, pin the one you want:

```bash
glight devices use <id>        # pin a specific device (glight devices clear to unpin)
```

## Step 4: Generate a Test Scenario — From Inside Your Agent

Open your agent in the project. In **Claude Code**, `init` installs slash commands:

```
/glight-generate
```

This launches the generate workflow. The first time, the agent asks only for your app's ID: it reads it from the build files and confirms it with you, or asks you for it, then saves it to `config.json`. Then describe what you want to test:

Example prompt:

> "Test the login flow: 1) Launch the app, 2) Tap the login button, 3) Enter email 'test@example.com', 4) Enter the password from LOGIN_PASSWORD, 5) Tap Sign In, 6) Wait for home screen to load, 7) Verify welcome message appears"

The agent drives the app through `glight` verbs and writes a complete test scenario in JSON, including:

- Step definitions (launch, tap, type, wait, etc.)
- Assertions (element visibility, text content, etc.)
- Capture values for later verification
- Retry logic for flaky operations

A new scenario file is created in `.glight/scenarios/`. At the end, the agent offers to save what it learned about the app (how loading looks, the flow you just covered) to `config.json`; it saves only what you accept.

In **Cursor**, `init` installs a project rule instead — just ask the agent in plain language (e.g. *"generate a login test"*). **Any other agent:** run `glight mcp` (MCP prompts server) or read `glight bootstrap` + `glight guide generate`, then call the verbs directly.

### Optional: analyse the whole project first

`/glight-setup` (Claude Code) is an optional deep pass: the agent inspects the project, confirms what it finds with you, and fills in `config.json` (app IDs, environments, business domain, critical flows) before you write any test. With another agent, ask it to set up the project for glight. Generate does not need it; run it when you want that context in place up front. See the [Setup guide](../guides/setup.md).

## Step 5: Execute the Test

```
/glight-execute
```

The agent replays the scenario and:

1. Lists available scenarios
2. Confirms device connection
3. Installs a named artifact if you gave one; otherwise checks the app is installed and, if it is not, asks you to install it (it never builds the app)
4. Replays the scenario with `glight run <scenario>`, then judges any assertion the CLI could not decide
5. Captures observations (flakiness, regressions, state context)
6. Generates a detailed result report

Results are saved to `.glight/results/<run_id>.json`.

You can also replay a saved scenario yourself, with no agent: `glight run .glight/scenarios/<scenario>.json` exits `0` when it passed, `6` when the test failed, and `7` when an assertion still needs an agent's judgment. See the [Execute guide](../guides/execute.md#unattended-replay-with-glight-run).

## Step 6: Review Results

Open the result file in your editor:

```bash
cat .glight/results/<run_id>.json
```

The result includes:

```json
{
  "run_id": "login_flow_20250227_143022",
  "scenario_id": "login_flow",
  "status": "passed",
  "steps_executed": [
    {
      "step_id": "launch_app",
      "status": "passed",
      "duration_ms": 2300
    },
    {
      "step_id": "tap_login_button",
      "status": "passed",
      "duration_ms": 450
    }
    // ... more steps
  ],
  "observations": [
    {
      "type": "regression",
      "message": "Login button styling differs from reference screenshot"
    }
  ]
}
```

## Common Next Steps

### Generate More Tests

Repeat Step 4 with different user flows:

- Onboarding flow
- Checkout flow
- User profile editing
- Search functionality
- Data filtering

### Organize Tests with Tags

Add tags to scenarios for easy filtering:

```json
{
  "scenario_id": "login_flow",
  "tags": ["critical", "authentication", "smoke-test"],
  "actions": [ ... ]
}
```

Then ask your agent to execute only the critical-tagged scenarios.

## Troubleshooting

### No device listed by `glight devices`

Ensure an emulator/simulator is running or a physical device is connected and authorized. See the [installation guide](installation.md) for platform-specific device setup.

### Generate can't find the app package

The app must be:

1. Built successfully in the project
2. Installed on the connected device/simulator

Name the path of a build you already have when you start the run and the agent
installs it with `glight install`. Without an artifact, the agent asks you to
install the app yourself: generate and execute never build the app.

### Tests fail with "element not found"

Common causes:

1. App is still loading — Use `wait_for_element` in the scenario
2. Element is off-screen — Use `scroll_to_element` before tapping
3. Different environment — Verify you're testing the correct environment (staging vs production)

Check the result observations for hints about what went wrong.

## What's Next?

- **[Core Concepts](../concepts/architecture.md)** — Understand the brain/hands architecture
- **[Guides](../guides/setup.md)** — Deep dive into each command
- **[Reference](../reference/assertions.md)** — Complete list of assertion types
- **[Examples](../examples/android.md)** — Real-world test scenarios

---

**Congratulations!** You've completed your first mobile test. Now explore the full documentation to master advanced features like result observations, custom assertions, and CI/CD integration.
