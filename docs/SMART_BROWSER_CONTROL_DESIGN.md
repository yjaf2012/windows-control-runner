# Smart Browser Control Design

## Purpose

Windows browser control must be intelligent. It cannot depend on hard-coded selectors and one-off scripts for every website.

The current `browser-recipe` system is useful as a replay/execution format, but it is not the intelligence layer. The intelligence layer must observe the page, infer what can be acted on, choose an action, execute it, verify that it worked, and retry with another method when it fails.

## Core Loop

The smart browser controller uses this loop:

1. Observe the current browser state.
2. Build a compact page model.
3. Choose the next action from the user goal and page model.
4. Execute through a reliable primitive.
5. Verify the page changed as expected.
6. Retry or re-plan when verification fails.

This replaces the old pattern of manually writing a fixed script for every website.

## What Recipe Becomes

Recipe JSON remains useful, but only as:

- A replay artifact for flows that are already proven stable.
- A log of successful actions.
- A reusable shortcut for repeated workflows.

Recipe must not be the first answer for unknown pages. For unknown pages, the first answer is observation.

## Browser Intelligence Layers

### 1. Substrate Layer

Existing low-level capabilities stay here:

- `edge_cdp.cjs`: Edge CDP, tabs, navigation, DOM eval, screenshots, file input, downloads.
- `core.cjs`: UIA, screenshots, hardware mouse, hardware keyboard, clipboard paste.
- `browser_safety.cjs`: risk classification and blocking.

This layer should not contain site-specific behavior.

### 2. Observation Layer

New module: `smart_browser.cjs`.

It builds a page model from CDP and screenshots:

- `url`, `title`, and visible body text.
- Click candidates: buttons, links, role=button, clickable divs, media cards.
- Input candidates: input, textarea, contenteditable.
- Media candidates: video, image, thumbnail, canvas.
- Overlay candidates: fixed/sticky elements, high z-index panels, modal-like containers.
- Scroll containers: elements with overflow and scrollHeight > clientHeight.
- Text anchors: visible text snippets with bounding boxes.
- Screenshot path for evidence.

Each candidate gets a stable temporary ID for the current observation, such as `c12`.

### 3. Intent Action Layer

Actions should express intent, not only selectors:

- `click_text`: click visible text by exact/fuzzy/regex match.
- `click_candidate`: click a candidate from the observation model.
- `smart_click`: try selector, text, candidate, coordinate click, and verification.
- `paste_text`: focus an input/editor and use hardware Ctrl+V.
- `scroll_container`: scroll the best matching scroll container, not blindly `window`.
- `wait_for_text`: wait until text appears in page/overlay/container.
- `wait_for_change`: wait for URL, modal, text, candidate count, or screenshot change.

### 4. Verification Layer

Every meaningful action needs a verification target.

Examples:

- Click a video card: verify URL contains `modal_id`, a player appears, or overlay count increases.
- Open comments: verify visible text includes `comments`, `reply`, `comment input`, or comment count.
- Submit an AI prompt: verify input clears, answer area appears, or response text streams.
- Upload a file: verify preview image appears or file input value changes.

If verification fails, the controller must not pretend success. It retries another strategy or reports a clear evidence-backed failure.

### 5. Planner Layer

The first implementation should be assisted by Codex reasoning:

- The CLI exposes smart primitives.
- Codex calls `browser-observe`, reads candidates, chooses the next smart action, and verifies.
- `browser-smart <goal> [url]` returns a plan and ranked actions.
- `browser-agent <goal> [url]` executes the observe/act/verify loop and writes an evidence log.

## Required Smart Commands

Planned CLI commands:

```powershell
node src/cli.cjs browser-observe [url]
node src/cli.cjs browser-click-text <text>
node src/cli.cjs browser-click-candidate <candidateId>
node src/cli.cjs browser-smart-click <intent>
node src/cli.cjs browser-scroll-container <intent>
node src/cli.cjs browser-wait-text <text>
node src/cli.cjs browser-smart <goal> [url]
node src/cli.cjs browser-agent <goal> [url]
```

## Candidate Ranking

Candidates should be ranked by:

- Visibility and size.
- Role: button/link/input/media/card.
- Text match quality.
- Position in viewport and active overlay.
- Whether it is disabled/hidden.
- Whether it is likely destructive or high-risk.

For sites such as Douyin, class names are hashed and unstable, so text, geometry, role, and overlay context matter more than selectors.

## Retry Strategy

`smart_click` should escalate like this:

1. DOM click on stable selector if available.
2. DOM click on candidate or text match.
3. CDP mouse click at candidate center.
4. Hardware mouse click if browser is foreground.
5. Re-observe and report failure with screenshot evidence.

Each attempt must verify success before the next step.

## Safety Rules

The smart layer must keep the existing safety policy:

- Block pay, purchase, checkout.
- Block delete/remove/destructive actions.
- Block send/publish/private message unless explicitly confirmed.
- Block password, OTP, token, banking, card fields.
- Block executable upload/install/permission grant.

Reading public pages, scrolling, opening videos, and reading comments are allowed.

## Douyin Validation Scenario

Douyin is the first validation target because it has the exact hard cases that broke the fixed approach:

- SPA route with `modal_id`.
- Video overlay.
- Comment panel hidden inside an overlay.
- Dynamic loading.
- Hashed class names.
- Scrollable internal containers.

Validation task:

1. Navigate to `https://www.douyin.com/jingxuan`.
2. Observe video/feed candidates.
3. Smart-click a video card.
4. Verify modal/video overlay opened.
5. Observe overlay and scroll containers.
6. Scroll the overlay container, not the page.
7. Wait for comment markers.
8. Extract comments and shopping-intent keywords.

Success means the system returns comment-like text or a clear reason why comments are unavailable in the current page/login state.

## Implementation Sequence

1. Clean duplicated helpers in `edge_cdp.cjs`.
2. Add `src/smart_browser.cjs` with observation and candidate extraction.
3. Add CLI commands for observe, click candidate/text, scroll container, wait text.
4. Add verification options to click actions.
5. Update plugin skill docs so future browser tasks use smart control first.
6. Validate on Douyin comments.

## Non-Goals

- Do not hard-code Douyin selectors as the main strategy.
- Do not bypass login/CAPTCHA/MFA/rate limits.
- Do not remove recipe support; demote it to replay and shortcut use.
