# Windows Control Runner

This project provides Windows computer control capabilities, optimized for browser automation via Microsoft Edge CDP.

## Root Directory
`D:\Codex\windows-control-runner`

## When to Use
- Any task that requires browser automation on Windows (search, upload, download, form fill, AI chat tasks)
- Any task that requires file or GUI automation on Windows
- Replaces macOS-only computer-use approaches

## Mandatory Smart-Control Rule
For any new or dynamic browser task, start with the smart controller, not a website-specific script.

Default execution path:
```
node src/cli.cjs browser-agent "goal" [url]
```

Use `browser-smart` when you only need a plan, and use `browser-observe` plus generic actions when Codex needs to reason step by step. Create Recipe JSON only after the flow is proven and needs replay.

## Quick Start

### First-time login (one time only)
```
node src/cli.cjs browser-open-login <url>
```
Edge opens with a persistent profile; user logs in manually once. Cookies persist.

### Run a task
```
node src/cli.cjs doubao-white-bg <imagePath> <outputDir>
```

### Smart browser control (preferred for new tasks)
```
node src/cli.cjs browser-agent "goal" [url]
node src/cli.cjs browser-smart "goal" [url]
node src/cli.cjs browser-observe [url]
node src/cli.cjs browser-click-text <text>
node src/cli.cjs browser-click-candidate <candidateId>
node src/cli.cjs browser-scroll-container [hint]
node src/cli.cjs browser-wait-text <text>
```

### Run any Recipe JSON
```
node src/cli.cjs browser-recipe <recipe.json> [inputs.json]
```

## CLI Commands
```
# Browser
node src/cli.cjs browser-search <keyword>     Search via CDP
node src/cli.cjs browser-recipe <r> [i]       Run recipe JSON (all actions)
node src/cli.cjs tab-list                      List open Edge tabs
node src/cli.cjs tab-new <url>                 Open new tab
node src/cli.cjs tab-close [tabId]             Close tab
node src/cli.cjs tab-switch <index>            Switch tab
node src/cli.cjs browser-open-login <url>     First-time login
node src/cli.cjs doubao-login-check           Check login state

# UI Automation (Windows)
node src/cli.cjs observe                        Screenshot + UIA
node src/cli.cjs click <x> <y>                  Hardware mouse click
node src/cli.cjs paste <text>                   Clipboard + Ctrl+V
node src/cli.cjs press-key <key>                Hardware key press
node src/cli.cjs focus-window <name>            Focus window
```

## Recipe Actions (for browser-recipe JSON)
- `navigate` - Go to URL
- `wait_for_selector` - Wait for element (default: no visibility requirement)
- `focus` - Focus element via CDP
- `paste` - Paste text via hardware Ctrl+V (reliable with React SPAs)
- `click` / `submit` - Click element or submit form
- `set_file_input` - Upload file via CDP
- `set_download_behavior` - Configure download dir
- `wait_for_file` - Wait for downloaded file
- `wait_for_image` - Wait for non-blob images (excludes avatar/logo by default)
- `scroll_to` - Scroll element into view
- `screenshot` - Take screenshot
- `tab_new` / `tab_switch` / `tab_close` - Tab management
- `sleep` - Explicit wait

## Key Design Decisions
- Edge browser with persistent CDP profile (cookies survive restarts)
- Text input via `core.pasteText()` (clipboard + hardware Ctrl+V) - works with React/canvas editors
- Unknown browser tasks go through the smart observe/act/verify controller first
- `browser-recipe` JSON is replay/log infrastructure for proven flows
- Safety layer blocks dangerous operations (pay/delete/send/publish) by default

## Related Files
- `src/edge_cdp.cjs` - CDP client (29 exported functions)
- `src/browser_recipe_runner.cjs` - Recipe executor (20 action types)
- `src/browser_safety.cjs` - Safety classification
- `src/cli.cjs` - CLI entry point
- `src/core.cjs` - Windows core automation
- `recipes/` - Task recipe JSON files
- `.edge-cdp-profile/` - Persistent browser profile (do not delete)
