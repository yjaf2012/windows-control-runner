---
name: windows-core
description: Use this when a task needs Windows desktop control outside the browser, including screenshots, UIA observation, window focus, coordinate clicks, clipboard paste, or keyboard input.
---

# Windows Core Control

Use this skill for Windows-native GUI automation, not normal webpage automation. For browser tasks, prefer `windows-browser` and the Edge CDP task runner.

## Project Root

`D:\Codex\windows-control-runner`

## CLI Commands

```powershell
node src/cli.cjs observe
node src/cli.cjs capture [label]
node src/cli.cjs list-windows
node src/cli.cjs focus-window <name>
node src/cli.cjs click <x> <y>
node src/cli.cjs paste <text>
node src/cli.cjs press-key <key>
node src/cli.cjs dump-uia
```

## Design

- UIA for element detection.
- Hardware-level input for mouse, keyboard, and clipboard paste.
- App profiles for target resolution and high-risk action checks.
- Safety rules block sensitive send/pay/delete-style actions unless confirmed.
