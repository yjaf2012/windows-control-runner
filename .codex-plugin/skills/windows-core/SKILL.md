# Windows Core Control

Use this skill when the user asks to control desktop applications, click on screen coordinates, type text, press keyboard keys, or automate Windows-native applications (not browser-based).

## Project Root
D:\Codex\windows-control-runner

## CLI Commands (run from project root)
```
# Observe current screen state
node src/cli.cjs observe

# Take a screenshot
node src/cli.cjs capture [label]

# List windows
node src/cli.cjs list-windows

# Focus a window by name
node src/cli.cjs focus-window <name>

# Click at coordinates
node src/cli.cjs click <x> <y>

# Paste text (clipboard + Ctrl+V)
node src/cli.cjs paste <text>

# Press a key
node src/cli.cjs press-key <key>

# Dump UIA tree
node src/cli.cjs dump-uia
```

## Design
- Uses UIA (UI Automation) for element detection
- Uses keybd_event for hardware-level input simulation
- Uses SetCursorPos + mouse_event for clicks
- Profile matching for app-specific target resolution