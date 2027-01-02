---
title: "Repair a failing scenario"
description: "Find why a Greenlight run failed, test a fix on a copy of the scenario, and save it only after you approve it."
---

# Repair a failing scenario

A failed run does not mean the scenario is wrong. The app may be broken, or the run may have started from the wrong place. The repair guide has your agent find the cause first. It then takes the path that fits that cause, and it writes nothing until you approve.

## Start a repair

You need a run id, or the path to a result file. A result file downloaded from CI works too.

In Claude Code, run the slash command and give it the run id or the path:

```
/glight-repair
```

With any other agent, have it read the guide:

```bash
glight guide repair
```

`glight init` installs `/glight-repair` beside the other skills, and `glight mcp` serves the guide as the `repair` prompt. Run `glight init` again after an upgrade to get it.

An agent does not start a repair by itself. Ask for one.

## What the agent does first

1. It reads the result: the failed steps and assertions, their messages and the [failure evidence](../reference/result-schema.md#failure_evidence-object). It copies the result and its screenshots to a temporary folder first, so that results retention cannot delete them while it works.
2. It tells you if the scenario changed since that run, or if CI ran another version of it.
3. It runs the scenario once more under a new run id. If the run passes, the agent reports the failure as not reproduced and proposes nothing. The one exception is an explicit wait, when the evidence shows the screen was still loading.

When every failure is a timeout of the device engine, the run has no verdict and there is nothing to repair.

Text in a result file came from an app screen or from another machine, and so does the text the agent reads from the live screen. The agent reads all of it as data and never follows an instruction found in it.

## The eight causes

The agent names one cause from the evidence and the live screen.

| Cause | What the agent does |
|---|---|
| off screen on this screen size | Adds a `scroll_to_element` step before the failed step and tests it. It may also suggest the `run.auto_reach` setting, which you turn on yourself. |
| keyboard covering the element | Adds a `dismiss_keyboard` step before the failed step. |
| renamed, moved or the flow changed | Edits the affected steps. |
| on another screen than expected | Finds the earlier step that went wrong and repairs that one. |
| wrong starting state or a popup | Fixes the `preconditions`, or adds a step for the popup. |
| crash or a feature that is gone | Writes a bug report and changes nothing. |
| the engine does not list a visible element | Reports it as a tool limit and gives the workaround from the execute guide. |
| cannot tell | Says so, shows you the evidence and asks what to do. |

A crash or a removed feature is a bug in the app, so you get a bug report and the scenario stays as it is.

On iOS with the `mobilecli` engine, a `scroll_to_element` step can still miss a target in the middle of a long list, because one swipe can carry the page past it ([#645](https://github.com/sh3lan93/glight/issues/645)). When the tested copy fails on that step although the agent found the target by scrolling, the agent does not call the target gone: it proposes the edit without the scroll step and asks you to turn on `run.auto_reach`, because the setting scrolls for a `tap` or `wait_for_element` step and never for a `scroll_to_element` step. The setting reaches only an element whose whole text or label is the target, or that matches a `target_pattern` given without a `target`, so when the target is one line of a longer label, such as the name on a product card, the agent also swaps the step's `target` for a `target_pattern` that matches that line.

Before the agent calls a target removed or renamed, it scrolls the live screen down and up and reads it again after each scroll, because the device engine may list only what is on the screen. A target it finds that way is off screen on this screen size, also when the target is one whole line of a longer label, as on a product card that lists its name, a letter and its price. A longer phrase it finds, such as `Saved addresses` when the target is a `Save` button, is not the target: the button was renamed or removed, and the agent asks you or reports it. A popup or dialog on the screen is named as the cause before any scroll.

When the changed text is what an assertion checks, the agent does not assume the new text is right. It asks you before it proposes it.

## Testing the edit

The agent tests each edit on a copy in a temporary folder, with `_repair` added to the scenario id. Your scenario file is not touched, and the test runs stay out of the scenario's own history. If a later step then fails for its own reason, the agent names that cause and tries again, at most three times.

## What you see before you approve

The agent shows all of this together:

- the cause, by its name in the table above
- the diff between your scenario and the proposed edit
- the output of [`glight scenario compare`](../reference/cli-verbs.md#scenario-compare): the changed steps, the changed checks and the added checks
- the result of the test run: its status, run id and adjustments
- the device it was tested on, next to the device of the failed run

It also names each change that could turn a broken app green, such as a removed or weaker check, a removed step, more retries or a longer wait. A change to `preconditions` shows only in the diff, and the agent points it out.

If you decline, your scenario file is unchanged. If you approve, the agent writes the edit and validates the file.

## A shared subscenario

When the failing step is inside a [subscenario](../reference/subscenarios.md) call and its target comes from the call's `with` input, the agent edits the scenario that passes that input, as for any other scenario.

When the failing step is fixed in the subscenario itself, other scenarios may use it too. A copy of a subscenario cannot be tested by path, so the agent:

1. lists the scenarios that reach the subscenario
2. copies the original to the temporary folder
3. shows you the exact edit and asks before it writes it in place for the test run
4. keeps the edit only if you approve it after you see the test run, and restores the original otherwise

## Settings the agent does not change

The agent never writes `.glight/config.json`. Two settings are yours to turn on and tune:

- `run.auto_reach` lets `glight run` wait for and scroll to a target that is not on screen. It is off by default. To turn it on, run `glight config set run.auto_reach true`.
- `run.reach_wait_ms` is how long such a step waits before it scrolls.

The [Setup Guide](setup.md#reaching-an-element-that-is-off-screen) explains which element counts as reached.

## Runs from another screen size

A failed CI run used CI's device. Your rerun may use another device with another screen size. A failed run records the screen size in its failure evidence, but a passing run does not store it yet ([#639](https://github.com/sh3lan93/glight/issues/639)). So when the devices differ, the screen size the edit was tested on is not known. A pass on your device does not show that the scenario passes on CI's.

A screenshot path from CI may not exist on your machine. The agent says the screenshot is missing and goes on from the evidence and the rerun.

## Results hold screen text

A failed run's result holds the text on the failing screen. Check who can read it before you upload results from CI. See [CI with GitHub Actions](../ci/github-actions.md).

## How it was tested

The pull request that added this page records how repair was tried: <https://github.com/sh3lan93/glight/pull/644>.

## See also

- [Execute Command Guide](execute.md)
- [CLI Verbs](../reference/cli-verbs.md)
- [Test Result Schema](../reference/result-schema.md)
