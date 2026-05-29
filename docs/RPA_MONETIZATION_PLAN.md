# Browser RPA Monetization Plan

## Decision

Windows Control Runner should be deepened as a practical browser RPA engine first, not as a general "AI controls everything" system.

The short-term business entry is:

> Customer gives a repeated browser workflow -> run it once with `browser-agent` -> stabilize it as a Recipe -> replay it on demand -> charge per job or per month.

The long-term technical base remains Windows computer control, but the first sellable surface is browser automation because it is easier to verify, safer to operate, and already supported by Edge CDP, persistent login state, Recipes, evidence runs, and safety checks.

## Why This Direction

- Real users already pay for repeated browser work: uploads, form filling, data export, backend copying, and monitoring.
- The project already has the right primitives: `browser-agent`, `browser-observe`, `browser-recipe`, file upload, download handling, persistent Edge profile, and run evidence.
- Browser workflows are easier to scope than full desktop control and can be turned into reusable Recipes after one successful proof.
- WCUC and desktop UI control stay valuable, but should support browser RPA instead of pulling the project back into a broad architecture rewrite.

## What To Avoid

- Do not start by building a universal desktop agent.
- Do not write website-specific scripts before proving the flow with smart browser control.
- Do not pursue risky flows that publish, send, delete, pay, or bypass verification without explicit human confirmation.
- Do not spend tomorrow polishing packaging, branding, or installer work before one sellable workflow is demonstrated.

## First Sellable Use Cases

1. Batch upload: products, images, copy, listings, documents, or media assets.
2. Data extraction: backend reports, order data, competitor prices, comments, leads, and status pages.
3. Repeated data entry: spreadsheet rows into web forms, one platform copied into another, CRM or admin panel updates.
4. Monitoring: login-preserved dashboard checks with screenshots, exports, and alerts.

## Tomorrow's Starting Plan

1. Pick one concrete demo workflow with low risk and obvious value.
2. Run it through `node src/cli.cjs browser-agent "goal" [url]`.
3. Capture the successful action trail and evidence in `runs/`.
4. Convert the proven flow into a Recipe JSON only after it works.
5. Replay the Recipe with sample inputs and document the result.
6. Write a short service offer: what task it automates, what inputs are needed, what output the customer receives, and what human confirmation remains.

## Recommended First Demo

Use a safe local or low-risk web form workflow:

> Spreadsheet/sample rows -> open web form -> fill fields -> upload a sample file if needed -> stop before final publish/send -> save screenshot evidence.

This demonstrates the paid promise without touching customer accounts or high-risk actions.

## Pricing Hypothesis

- One-off workflow setup: 500-2000 CNY depending on complexity.
- Monthly replay/maintenance: 300-1500 CNY for small repeated tasks.
- Higher pricing only after the workflow saves measurable labor or handles frequent volume.

## Success Criteria

A workflow is sellable when it has all of these:

- Inputs are clearly defined.
- Browser login state is persistent and recoverable.
- The flow can be replayed from a Recipe.
- Evidence is saved for each run.
- Risky final actions stop at human confirmation.
- Failure modes are understandable enough to quote maintenance work.

## Project Priority Order

1. Browser RPA demos and Recipes.
2. Recipe replay reliability and input handling.
3. Evidence, safety, and handoff polish.
4. Desktop WCUC only where browser automation cannot finish a workflow.
5. CLIProxyAPI as internal infrastructure, not the main product surface.

