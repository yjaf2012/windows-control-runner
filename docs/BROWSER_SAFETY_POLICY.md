# Browser Safety Policy

Windows Control Runner browser automation follows a deny-by-default policy for high-risk actions.

## Risk Levels

Low risk:

- observe
- screenshot
- DOM read
- normal navigation to localhost/Bing fixtures
- normal text entry into non-sensitive fields

Medium risk:

- click
- submit
- file input upload
- download behavior
- JavaScript dialog handling
- permission/human-handoff detection

Medium-risk actions are allowed but must produce evidence.

High risk:

- pay / purchase / checkout
- delete / remove
- send / publish / post
- authorize / grant permission
- install / run executable
- upload executable files
- fill sensitive fields such as password, OTP, token, card, CVV, identity, bank, wallet
- click/submit selectors that look like pay, delete, send, publish, authorize, install, run

High-risk browser recipe actions are blocked unless the caller passes explicit confirmation.

## Current Enforcement

Implemented in:

```text
src/browser_safety.cjs
src/browser_recipe_runner.cjs
```

The recipe runner calls `assertBrowserRecipeAllowed()` before opening Edge. High-risk recipes fail before browser control starts unless the CLI or inputs pass explicit confirmation.

Verified block example:

```text
recipes/dangerous_pay_test.json
```

Default result:

```text
BROWSER RECIPE BLOCKED: high risk action requires confirmed=true. [1] dangerous selector/action target: #pay-now
```

## Human Handoff

Permission prompts, captchas, anti-bot pages, login/MFA, native file pickers, and other OS/browser prompts should not be bypassed.

The runner should:

1. Detect the condition.
2. Save screenshots and state JSON.
3. Mark `requiresHuman=true`.
4. Stop or pause for user action.
5. Continue only after explicit user confirmation.

## Evidence Requirements

Every browser task should save:

- `result.json`
- `recipe.json`
- `target.png`
- `before.png` / `after.png` when available
- DOM/file/dialog/permission state used for verification

## Remaining Work

- Add pause/resume support for human handoff.
- Expand sensitive selector vocabulary based on real tasks.