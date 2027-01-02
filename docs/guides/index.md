---
title: "Guides"
description: "The setup, generate, execute and repair command guides for Greenlight, with the canonical end-to-end walkthrough linked from Quick Start."
---

# Guides

These guides cover each `glight` command in depth. For the full end-to-end path — install, init, device, generate, execute — use [Quick Start](../getting-started/quick-start.md), which is the canonical walkthrough. Come back here when you want the details of one stage.

- [Setup Guide](setup.md) — The workspace `glight init` creates (and `glight setup`, its scripted form), and the optional setup workflow that analyzes your project into `config.json`.
- [Generate Guide](generate.md) — How the agent turns a plain-English description into a validated JSON scenario, including element resolution and retries.
- [Execute Guide](execute.md) — How scenarios are replayed, how mechanical and agent-judged assertions are decided, and how to read the result report.
- [Repair a failing scenario](repair.md) — How the agent finds why a run failed, tests a fix on a copy and saves it only after you approve.
- [Upgrade to 3.0](upgrade-to-3.md) — Moving a Greenlight 2.x project to 3.0: drop `--mode`, unset the removed config keys, re-run `glight init`.
- [Upgrade to 2.0](upgrade-to-2.md) — Moving a `mobile-automator` 1.x project to Greenlight: install `glight-cli`, run `glight migrate`, rename your environment variables.

New to the tool? Read [Core Concepts](../concepts/index.md) for the architecture before the command details.
