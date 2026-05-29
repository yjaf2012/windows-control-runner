# DeepSeek Task A — Window/UIA 基础修复任务书

## 背景

Windows Computer Use Core V1 已完成骨架，但主会话复核发现：

- `listWindows()` 在 smoke 中返回 0，不可信。
- UIA 初版存在 TrueCondition 写法错误，主会话已修复。
- UIA 对 Weixin 当前窗口返回 elements=0，后续需要结构化降级。

V2 必须先修 Window/UIA 基础，否则 Profile、Resolver、Verify 都没有可靠上下文。

## 工作目录

```text
C:\Users\Administrator\.openclaw\workspace\windows-computer-use-core
```

只允许修改该目录内文件。

## 必须阅读

- `docs/V2_DESIGN.md`
- `docs/PARENT_REVIEW.md`
- `src/modules/window.cjs`
- `src/modules/uia.cjs`
- `src/core.cjs`
- `tests/smoke.cjs`

## 目标

### 1. 修复/增强 window.cjs

新增/确保导出：

```js
listWindows()
getForegroundWindow()
focusWindow(nameOrPidOrHwnd)
```

`listWindows()` 返回：

```json
[
  {
    "hwnd": 123456,
    "title": "...",
    "processName": "...",
    "processId": 1234,
    "rect": {"x":0,"y":0,"w":100,"h":100},
    "isVisible": true,
    "isMinimized": false
  }
]
```

要求：
- 不能因为单个窗口异常导致整体失败。
- 如果 PowerShell JSON 单对象/空对象，要统一成数组。
- PowerShell 输出必须是 UTF-8/JSON 可解析。
- 如果确实没有窗口，返回 `[]`，但 tests 需要打印诊断信息。

### 2. 增强 uia.cjs

新增/确保导出：

```js
dumpActiveWindowElements()
findElementByName(name, opts)
invokeElementByName(name, opts)
```

返回必须结构化：

```json
{
  "ok": true,
  "hwnd": 123,
  "processName": "...",
  "title": "...",
  "elements": [],
  "error": null,
  "diagnostics": {}
}
```

要求：
- 异常时不抛到顶层，返回 `{ok:false,error:"..."}`。
- 如果元素为 0，也要返回 ok true/false 的明确原因。
- 不要盲目 Invoke；只在函数被显式调用时 Invoke。

### 3. 更新 core.cjs

导出：

```js
getForegroundWindow
findElementByName
invokeElementByName
```

`observe()` 增加：

```json
{
  "foregroundWindow": ...,
  "windowsCount": n
}
```

### 4. 新增 tests/window.test.cjs

测试内容：

- module loading
- listWindows 返回数组
- getForegroundWindow 返回结构化对象或 ok:false 结构
- focusWindow 对不存在窗口抛出可读错误
- dumpActiveWindowElements 不崩
- findElementByName 对不存在元素返回 invoked/find=false，不崩

### 5. 更新 docs/VALIDATION.md

追加 Task A 验证结果。

## 验证命令

必须运行：

```bash
node tests/window.test.cjs
node tests/smoke.cjs
node src/cli.cjs --help
```

## 禁止事项

- 不要自动打开微信/QQ。
- 不要点击任何真实坐标。
- 不要发送消息。
- 不要修改 OpenClaw/Gateway 配置。
- 不要杀进程/重启服务。

## 汇报格式

完成后汇报：

```text
- 修改文件
- 新增函数
- 验证命令结果
- 仍存在的问题
```
