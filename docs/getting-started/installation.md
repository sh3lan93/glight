---
description: "Install the host-agnostic glight CLI from npm, wire it into your project and agent, and verify your device is visible."
---

# Installation

`glight` is a host-agnostic CLI. You install it once from npm, then wire it into each mobile project with `glight init`, which also creates the project's `.glight/` workspace.

## Prerequisites

Before installing Greenlight, ensure you have:

- **Host OS** — macOS or Linux. On Windows, use WSL2 (see below)
- **Node.js** v22.12 or higher (required for mobile-mcp automation engine)
- **An AI coding agent** — Claude Code, Cursor, Gemini CLI, GitHub Copilot, OpenAI Agents, or any MCP-capable agent
- A **mobile project** (Android, iOS, Flutter, React Native, KMP, or CMP)
- A **connected device or simulator** for running tests

### Windows hosts (WSL2)

`glight` runs on macOS and Linux only. Its device session is built on POSIX primitives (a Unix domain socket, `ps`, process-group signals), so on native Windows npm refuses the install with `EBADPLATFORM`. Install and run `glight` inside a WSL2 Linux distribution instead.

The device or emulator must be reachable from inside WSL — for example, pass a USB device through with [`usbipd-win`](https://github.com/dorssel/usbipd-win), or `adb connect` to an emulator running on the Windows side. WSL2 is the expected route, but it is not exercised in CI. See [Troubleshooting](https://github.com/sh3lan93/glight/blob/main/TROUBLESHOOTING.md#-glight-refuses-to-run-on-windows).

### Platform-Specific Requirements

#### Android
- Android SDK installed. CI verifies Android 16 / API 36 emulators only; older API levels are expected to work but are not verified, and some engine fixes need API 36 (see [Known limitations](#known-limitations))
- ADB (Android Debug Bridge) available in your PATH
- Android Emulator running OR physical device connected via USB
- Device must be in developer mode with USB debugging enabled

#### iOS
- Xcode and Command Line Tools installed
- iPhone simulator booted, or physical device connected. CI verifies simulators on the newest iOS runtime of the hosted macOS runner; real iOS devices are not verified ([details](../reference/ios-verification.md))
- Sufficient disk space for simulator images (~10GB)

## Installation Steps

### 1. Install `glight`

```bash
npm i -g glight-cli      # exposes `glight` globally
```

This puts the `glight` command on your PATH (plus `glight-cli`, the same CLI under the package's name, which is what `npx` runs) and pulls in the pinned mobile-mcp automation engine, which is resolved from `node_modules` — nothing is fetched at runtime.

To run a verb without installing anything globally, use `npx glight-cli <verb>`.

Upgrading from `mobile-automator` 1.x? The package, the command and the workspace folder were renamed in 2.0. Follow [Upgrade to 2.0](../guides/upgrade-to-2.md): install `glight-cli`, run `glight migrate` in each project, and rename your `MAUTO_*` environment variables.

Upgrading an existing project? Re-run `glight init` in it to refresh the agent files. From 3.2, `init` also creates the `.glight/` workspace if it is missing. It is safe to repeat and never rewrites an existing `config.json`.

#### From source instead

Only needed if you want unreleased changes or intend to contribute:

```bash
git clone https://github.com/sh3lan93/glight
cd glight
npm install && npm link        # exposes `glight` globally
```

### 2. Verify the CLI Is Available

```bash
glight --help
```

You should see the list of `glight` verbs.

### 3. Wire It Into Your Project and Agent

From the root of any mobile project:

```bash
cd /path/to/your/mobile-app
glight init                     # detects your agent; or: --agent claude | cursor | gemini | copilot | agents | all
```

- `init` installs native Agent Skills into the host's skills directory (`.claude/skills/`, `.cursor/skills/`, `.gemini/skills/`, `.github/skills/`, `.agents/skills/`) and, for Claude Code and Cursor, also writes slash-commands/rules and the `glight` MCP entry (`.mcp.json`).
- Without `--agent`, `init` installs for every agent it detects; see [how `init` detects an agent](../reference/cli-verbs.md#how-init-detects-an-agent).
- `init` also creates the `.glight/` workspace and a starter `.glight/config.json`, and reports it in `data.workspace`.
- `glight setup` creates the same workspace without the agent files. Use it in scripts and CI.
- The first time you ask your agent to generate a test, it asks only for your app's ID. `/glight-setup` (Claude Code), or asking another agent to set up the project, is an optional deep pass that analyses the whole project into `config.json` first.

### 4. Verify Your Device Is Visible

```bash
glight devices                  # lists devices; glight devices use <id> to pin one
```

If a device or running emulator/simulator appears here, `glight` can drive it. If more than one is listed, pin the one you want with `glight devices use <id>` (and `glight devices clear` to unpin).

## Supported Platforms

`glight` drives the app on screen through the device's accessibility tree, so it does not depend on how the app was built. Your agent reads the project during the optional setup pass (`glight guide setup`) to infer its platform and business domain; the CLI itself detects neither.

| Device | Status | Verified by |
|--------|--------|-------------|
| **Android emulator** | Verified | Sample-app E2E (Flutter) on API 36, on both engines; weekly showcase replay (Compose Multiplatform); [Notesnook case study](../case-studies/notesnook.md) (React Native) |
| **Android real device** | Expected to work, not verified | No CI job |
| **iOS simulator** | Verified, not a required check | Weekly sample-app E2E (Flutter) and showcase replay ([details](../reference/ios-verification.md)) |
| **iOS real device** | Expected to work, not verified | No CI job and no recorded manual run ([details](../reference/ios-verification.md)) |

App frameworks exercised in CI: Flutter, React Native and Compose Multiplatform. Native Android and native iOS apps go through the same engine path; Kotlin Multiplatform apps with native UI are not exercised separately.

### Known limitations

- **Flutter text fields:** on the default engine, Android text-field labels can be missing from `glight elements`, and on an iOS simulator they are missing when the app is built with a recent Flutter ([#251](https://github.com/sh3lan93/glight/issues/251), [#440](https://github.com/sh3lan93/glight/issues/440)). On Android, `glight config set engine legacy` recovers them from API 36 only ([details](../flutter-test-automation.md)).
- **Real devices:** see the table above; plan for that gap if your release gate needs them.

## Using Another Agent

`glight init` ships native Agent Skills for Claude Code, Cursor, Gemini CLI, GitHub Copilot (`copilot`), and OpenAI Agents (`agents`). Any other AI agent can drive `glight` without an adapter:

- **MCP (recommended):** point your MCP-capable agent at the prompts server — `glight mcp` (stdio) — which exposes the `generate` / `execute` / `setup` workflows as prompts. Register it like any MCP server: command `glight`, args `["mcp"]`.
- **Plain shell:** have the agent read `glight bootstrap` once (the verb map + invariants), then read `glight guide <topic>` for a workflow and call the verbs (`glight elements`, `tap`, `type`, `assert`, …) directly. Every verb returns the `{ok, data, error, hint, schema_version}` envelope.

## Troubleshooting Installation

### "glight: command not found"

The install didn't expose the command, or your shell hasn't picked up the new PATH entry.

**Solution:**
1. Re-run `npm i -g glight-cli` (or, for a source checkout, `npm link` from inside the cloned repository)
2. Check that npm's global bin directory — `$(npm prefix -g)/bin` — is on your PATH
3. Verify installation: `which glight`
4. Restart your terminal and try again

### "npm install" fails

The pinned mobile-mcp dependency couldn't be installed.

**Solutions:**
- Check your internet connection and access to the npm registry
- Ensure Node.js is v22.12 or higher: `node --version`
- Clear the npm cache and retry: `npm cache clean --force && npm install`

### Platform Detection Fails

Setup can't detect your mobile project platform.

**Solutions:**
1. Ensure you're in the **root directory** of your mobile project
2. Supported detection patterns:
   - **Android**: `build.gradle`, `AndroidManifest.xml`, `src/main/`
   - **iOS**: `.xcodeproj/`, `Podfile`, `Info.plist`
   - **Flutter**: `pubspec.yaml`
   - **React Native**: `react-native.config.js`, `package.json` with React Native dependency
3. If detection still fails, setup will prompt you to select manually

### "ADB not found" (Android)

Android Debug Bridge (ADB) is not installed.

**Solutions:**
- Install Android SDK and add it to your PATH
- Or manually add ADB: `export PATH=$PATH:~/Library/Android/sdk/platform-tools`
- Verify: `adb devices`

### Device Not Detected

`glight devices` shows nothing.

**Android:**
1. Check USB cable connection
2. Enable Developer Mode on device
3. Enable USB Debugging
4. Authorize the computer on your device
5. Run: `adb devices`

**iOS:**
1. Trust the computer on your device
2. Check Xcode can see the device: `xcrun simctl list`
3. For simulators, ensure Xcode is updated

## Next Steps

Once installation is verified:

1. **[Quick Start](quick-start.md)** — Run your first test (measured: a median of 1.6 minutes from install to the first passing `glight run`, see the [benchmark](../case-studies/benchmark.md))
2. **[Setup Guide](../guides/setup.md)** — Understand the setup workflow
3. **[Architecture](../concepts/architecture.md)** — Learn how Greenlight works

---

**Need more help?** See the [Troubleshooting Guide](../faq.md) for additional solutions.
