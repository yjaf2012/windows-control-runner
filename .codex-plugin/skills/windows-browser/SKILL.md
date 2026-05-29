# Windows Browser Control

Use this skill when the user asks to control a web browser, visit websites, fill forms, upload/download files, or interact with web-based AI tools (like Doubao, ChatGPT, etc.) on Windows.

## Project Root
D:\Codex\windows-control-runner

## Mandatory Smart-Control Rule

For a new browser task, do not create a site-specific script or hard-coded recipe first. Always start with:

```powershell
node src/cli.cjs browser-agent "goal" [url]
```

Use `browser-smart "goal" [url]` when you only need a plan. For manual reasoning, use the recommended generic actions (`browser-click-candidate`, `browser-click-text`, `browser-scroll-container`, `browser-wait-text`) and re-observe after each meaningful action. Create a recipe only after a flow has been proven and needs replay.
## Control Policy
For unknown or dynamic websites, use the smart browser layer first. Do not start by writing fixed selectors or a one-off script. The correct workflow is observe -> choose candidate/action -> execute -> verify -> retry. Recipe JSON is for replaying proven flows, not for initial exploration.

## Key Capabilities
- Open/reuse Edge with persistent login profile (cookies survive restarts)
- Navigate to any URL
- Upload files via CDP setFileInput
- Input text via hardware Ctrl+V paste (react-safe, works with all editors)
- Click elements by CSS selector
- Wait for elements to appear (waitForSelector)
- Wait for AI-generated images (waitForImage, excludes blob/avatar)
- Download files (CDP + HTTP fallback)
- Multi-tab management (list/new/switch/close)
- Smart observation of visible candidates, overlays, and scroll containers
- Smart click by text/candidate with verification
- Smart scroll container with wheel fallback
- Smart agent loop: observe -> choose action -> execute -> verify -> retry
- Multi-step recipe execution for proven replay flows

## CLI Commands (run from project root)
```
# Run a recipe JSON task
node src/cli.cjs browser-recipe recipes/<task>.json [inputs.json]

# Quick browser search
node src/cli.cjs browser-search <keyword>

# Tab management
node src/cli.cjs tab-list
node src/cli.cjs tab-new <url>
node src/cli.cjs tab-switch <index>
node src/cli.cjs tab-close [tabId]

# First-time login for a website
node src/cli.cjs browser-open-login <url>

# Generic intelligent browser task
node src/cli.cjs browser-agent "goal" [url]

# Plan only, without executing actions
node src/cli.cjs browser-smart "goal" [url]

# Check login state
node src/cli.cjs doubao-login-check

# Pre-built task: Doubao white background image
node src/cli.cjs doubao-white-bg <imagePath> <outputDir>
```

## Smart Control Format
The smart layer returns observed candidates with IDs like c30 and containers like s5. Use these IDs for immediate action. Re-observe after each meaningful action and verify URL/text/overlay changes.

## Recipe JSON Format
Tasks are defined as JSON files with actions. Supported action types:
- navigate, wait_for_selector, focus, paste, click, submit
- set_file_input, set_download_behavior, wait_for_file, wait_for_image
- scroll_to, screenshot, sleep
- tab_new, tab_switch, tab_close
- set_value, select, check, handle_dialog, verify_dom, eval, bring_to_front

## Design Decisions
- Edge browser with persistent CDP profile at `.edge-cdp-profile/`
- Text input via hardware Ctrl+V (clipboard + keybd_event) - not DOM setter
- File upload via CDP DOM.setFileInputFiles
- Safety layer blocks dangerous operations by default
- Login once per site, cookies persist across restarts

## Related Files
- src/edge_cdp.cjs (29 CDP functions)
- src/browser_recipe_runner.cjs (20 action types)
- src/browser_safety.cjs
- src/cli.cjs
- src/core.cjs
- recipes/
