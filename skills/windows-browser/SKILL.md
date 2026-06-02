---
name: windows-browser
description: Use this when a task needs Windows browser automation through Microsoft Edge, including opening sites, observing pages, filling forms, uploading/downloading files, using persistent login state, or running the LLM-controlled task runner.
---

# Windows Browser Automation

Use this skill for browser tasks on Windows: searching, navigating websites, filling forms, uploading files, downloading files, using AI chat sites, or completing dynamic multi-step web workflows.

## Project Root

`D:\Codex\windows-control-runner`

## Default Path For New Browser Tasks

For new or dynamic browser tasks, start with the resilient LLM task runner:

```powershell
node src/cli.cjs task-run "goal" [url] [--confirmed] [--steps N]
```

This route observes the page, sends screenshots and DOM context to the LLM planner, executes generic browser actions, retries failed actions, detects stuck states, writes checkpoints, and uses strict goal completion checks.

Use `--confirmed` only when the user explicitly allows a high-risk operation. The safety layer blocks dangerous actions such as pay, delete, send, and publish by default.

## Useful Commands

```powershell
node src/cli.cjs task-run "goal" [url] --steps 30
node src/cli.cjs task-run "goal" --resume --run-dir runs\task-YYYYMMDD-HHMMSS
node src/cli.cjs browser-observe [url]
node src/cli.cjs browser-open-login <url>
node src/cli.cjs browser-smart "goal" [url]
node src/cli.cjs browser-click-text <text>
node src/cli.cjs browser-click-candidate <candidateId>
node src/cli.cjs browser-scroll-container [hint]
node src/cli.cjs browser-wait-text <text>
node src/cli.cjs tab-list
node src/cli.cjs tab-new <url>
node src/cli.cjs tab-switch <index>
node src/cli.cjs tab-close [tabId]
node src/cli.cjs browser-recipe recipes\<task>.json [inputs.json] [--confirmed]
```

## MCP Tools

When this plugin is installed, Codex can call MCP tools directly:

- `task_run`: run the resilient browser task runner.
- `browser_observe`: observe a page and save a screenshot.
- `browser_open_login`: open Edge for manual one-time login.
- `tab_list`, `tab_new`, `tab_switch`, `tab_close`: manage Edge tabs.
- `cli_run`: run an allowed project CLI command.

## Capabilities

- Edge CDP with persistent `.edge-cdp-profile` cookies.
- Multimodal LLM planning with screenshot input.
- Text entry via focus + Ctrl+A + clipboard paste for React/SPA reliability.
- Generic click/type/select/scroll/navigate actions.
- Page fingerprint and input value tracking.
- Checkpoints and resume support.
- Human handoff detection for login, captcha, permission, or verification walls.
- Safety blocking for high-risk operations unless explicitly confirmed.

Do not create site-specific scripts for new unknown flows first. Prove the flow with `task-run` or observe/act/verify, then create a recipe only when the flow is stable and needs replay.
