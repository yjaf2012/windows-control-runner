# Parent Review — WCUC Task A Window/UIA

时间：2026-05-25 16:32 Asia/Shanghai
复核人：Jarvis 主会话

## 复核结论

Windows Computer Use Core Task A 已完成并验证通过。

## 安全边界确认

已确认：
- 未自动打开微信/QQ。
- 未点击真实坐标。
- 未发送消息。
- 未修改 OpenClaw/Gateway 配置。
- 未杀进程/重启服务。

## 新增/增强能力

### window.cjs

新增/确认：

```js
listWindows()
getForegroundWindow()
focusWindow(nameOrPidOrHwnd)
```

`getForegroundWindow()` 已能返回：

```text
hwnd/title/process/processId/rect
```

### uia.cjs

新增/确认：

```js
dumpActiveWindowElements()
findElementByName(name, opts)
invokeElementByName(name, opts)
```

结构化返回：

```text
ok / error / diagnostics / elements
```

### core.cjs

已导出：

```js
getForegroundWindow
findElementByName
invokeElementByName
```

`observe()` 已增强 foregroundWindow/windowsCount 信息。

## 主会话验证命令与结果

### 1. `node tests\window.test.cjs`

结果：PASS

关键输出：

```text
=== ALL WINDOW TESTS PASSED ===
getForegroundWindow: hwnd=1246372, title="WteFly", process=WteFly-Parent
dumpUIA: ok=true, processName=WteFly-Parent, elements=100
findElementByName assertions PASSED
invokeElementByName assertions PASSED
```

### 2. `node tests\smoke.cjs`

结果：PASS

关键输出：

```text
=== ALL SMOKE TESTS PASSED ===
Capture OK: ...\captures\smoke_test_20260525_163105.png
UIA: processName=WteFly-Parent, elements=2
send: high — action type 'send' is high risk
press_key enter: medium — press_key/enter used — verify context before sending
```

### 3. `node src\cli.cjs --help`

结果：PASS

关键输出：

```text
Windows Computer Use Core V1 — CLI
observe / capture / list-windows / focus-window / click / paste / press-key / plan / dump-uia
```

## 当前限制

1. `listWindows()` 在当前 smoke/window.test 中仍返回 0，但 `getForegroundWindow()` 可用，UIA 可枚举 WteFly 元素。说明 EnumWindows 路径仍需后续排查。
2. CLI help 尚未展示 Task A 新增的 `getForegroundWindow/findElementByName/invokeElementByName` 命令入口；目前只是 core 导出。
3. 后续 Task B 应在 getForegroundWindow 基础上做 Profile/Resolver，不要依赖 listWindows 完全稳定后才推进。

## 下一步建议

- Task B：Profile + Resolver。
- 同时单独修 `listWindows()` EnumWindows 返回 0 的原因，必要时提供 PowerShell Get-Process fallback。
