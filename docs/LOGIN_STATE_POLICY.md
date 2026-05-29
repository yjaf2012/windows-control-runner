# Login State Policy

Windows Control Runner uses a persistent Microsoft Edge CDP profile for browser tasks:

```text
D:\Codex\windows-control-runner\.edge-cdp-profile
```

This profile is intentionally persistent. It stores browser cookies, local storage, session storage, and site login state.

## Rules

1. Do not delete `.edge-cdp-profile` during normal cleanup.
2. Cleanup may close Edge processes and CDP targets, but must not remove the profile directory.
3. Users log in manually once inside this dedicated Edge profile.
4. Later browser tasks reuse the same profile through `--user-data-dir`.
5. Login, CAPTCHA, MFA, QR scan, and phone verification are human handoff steps. The runner must not bypass them.

## Commands

Open a persistent login window:

```powershell
node src\cli.cjs browser-open-login https://www.doubao.com/chat/
```

Check Doubao login state:

```powershell
node src\cli.cjs doubao-login-check
```

## Doubao Workflow

1. Run `browser-open-login https://www.doubao.com/chat/`.
2. User completes login manually in the opened Edge window.
3. Run `doubao-login-check`.
4. If `loggedIn=true`, automated Doubao tasks may continue.

## Security

The runner never stores account passwords. It only reuses browser-managed cookies/session data in the dedicated profile.

To intentionally reset all browser login state, manually delete:

```text
D:\Codex\windows-control-runner\.edge-cdp-profile
```