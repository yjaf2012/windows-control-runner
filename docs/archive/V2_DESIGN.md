# Windows Computer Use Core V2 — 设计方案

> 目标：把 V1 的“可运行骨架”升级为可实操的 Windows Computer Use Core。V2 暂不追求接入 Codex/OpenClaw 成品插件，先把 Core 的窗口、UIA、Profile、验证、计划执行补稳。

## 一句话结论

V2 的核心不是增加更多底层动作，而是把动作升级成“有语义、有验证、有风险边界”的任务执行器：

```text
observe → resolve target → act → verify → record evidence
```

## V2 必须解决的问题

| 问题 | V1 状态 | V2 目标 |
|---|---|---|
| listWindows 返回不稳定 | smoke 中返回 0 | 稳定枚举当前桌面窗口，含 hwnd/title/processName/rect/isVisible |
| UIA 对微信元素少 | Weixin elements=0 | UIA 可用就用，不可用自动降级 Profile/缓存/OCR/视觉 |
| verifyBeforeSend 太弱 | 只检查 confirmed | 检查 activeWindow/contact/messagePreview/screenshotFreshness/evidence |
| runPlan 太底层 | 执行 action 数组 | 支持 task-level plan，例如 prepare_message |
| App Profile 只是配置 | 未参与核心决策 | Profile 决定目标解析优先级和风险策略 |
| 视觉未接入 | 只有坐标换算 | 接入最新截图约束和 grid/vision fallback 接口 |

## V2 架构增量

```text
src/
  core.cjs
  modules/
    window.cjs          # 修稳定枚举、窗口 rect、前景窗口
    uia.cjs             # 增加 findElement / clickElement / getTextCandidates
    profile.cjs         # 新增：加载 profiles/*.json，解析策略
    resolver.cjs        # 新增：按 UIA > profile cache > OCR/vision > xy 解析目标
    verifier.cjs        # 新增：动作后验证、发送前证据检查
    plan.cjs            # 新增：task-level plan 编译成 actions
    evidence.cjs        # 新增：截图、时间戳、动作日志证据包
    safety.cjs          # 增强 high-risk / medium-risk 策略
  adapters/
    codex-mcp.cjs       # 后续扩展工具，但 V2 不优先真实注册
  profiles/
    wechat.json
    qq.json             # 可预留
```

## 核心执行模型

### 1. Observe

返回结构：

```json
{
  "timestamp": "2026-05-25T...",
  "screenshot": { "path": "...png", "bounds": {"width":1920,"height":1080} },
  "foregroundWindow": { "hwnd": 123, "title": "微信", "processName": "Weixin", "rect": {...} },
  "windows": [ ... ],
  "uia": { "available": true, "elements": [ ... ], "error": null },
  "profileHints": { "matchedProfile": "wechat" }
}
```

### 2. Resolve Target

统一目标描述：

```json
{
  "target": {
    "kind": "send_button",
    "app": "wechat",
    "strategy": ["uia", "profile_cache", "vision", "xy"]
  }
}
```

解析优先级：

```text
UIA element match
→ profile cached point
→ OCR/text detection
→ GridVision latest screenshot target
→ explicit xy only if caller intentionally supplies it
```

### 3. Act

动作必须尽量语义化：

```json
{ "type": "paste_text", "target": "message_input", "text": "你好" }
{ "type": "click_target", "target": "send_button" }
{ "type": "prepare_message", "app": "wechat", "contact": "A初醒", "message": "你好" }
```

底层动作 `click_xy` 仍保留，但默认标记 `medium`。

### 4. Verify

每个任务必须返回证据包：

```json
{
  "ok": true,
  "stage": "ready_to_send",
  "evidence": {
    "beforeScreenshot": "...",
    "afterScreenshot": "...",
    "activeWindow": "微信",
    "contact": "A初醒",
    "messagePreview": "你好",
    "timestamp": "..."
  },
  "nextRequiredAction": "confirm_send"
}
```

## 发送策略

### 强制规则

1. `Enter` 不作为默认发送动作。
2. 中文输入只走 `pasteText`。
3. `send/publish/pay/delete` 必须 high risk。
4. V2 默认只做到 `ready_to_send`。
5. 真正发送必须显式 `confirm_send`，并且需要最新证据包。

### 发送按钮优先级

```text
UIA Invoke send button
→ profile cached send_button point
→ vision locate send button on latest screenshot
→ explicit xy with confirmation
```

## WeChat V2 Profile 设计

`profiles/wechat.json` 应包含：

```json
{
  "appId": "wechat",
  "windowMatch": {
    "processNames": ["Weixin", "WeChat"],
    "titleIncludes": ["微信", "WeChat"]
  },
  "inputPolicy": {
    "text": "clipboard_ctrl_v",
    "enterAsSend": false
  },
  "targets": {
    "search_box": {
      "uia": [{"nameIncludes": ["搜索"], "controlTypes": ["编辑"]}],
      "cacheKeys": ["wechat.search"]
    },
    "message_input": {
      "uia": [{"nameIncludes": ["输入"], "controlTypes": ["编辑"]}],
      "cacheKeys": ["wechat.input"]
    },
    "send_button": {
      "uia": [{"nameIncludes": ["发送"], "controlTypes": ["按钮"]}],
      "cacheKeys": ["wechat.send"],
      "risk": "high"
    }
  },
  "tasks": {
    "prepare_message": [
      "focus_app",
      "open_or_focus_contact",
      "paste_message",
      "capture_ready_to_send",
      "verify_before_send"
    ]
  }
}
```

## V2 接口设计

### Core 导出新增

```js
loadProfile(app)
matchProfile(observation)
resolveTarget(targetSpec, observation)
clickTarget(targetSpec, opts)
prepareMessage({ app, contact, message, dryRun })
verifyReadyToSend(ctx)
createEvidence(stage, data)
```

### CLI 新增

```bash
node src/cli.cjs observe --json
node src/cli.cjs profile-match
node src/cli.cjs resolve-target wechat send_button
node src/cli.cjs prepare-message wechat "A初醒" "你好" --dry-run
node src/cli.cjs verify-ready evidence.json
```

### MCP 工具 V2 新增

只暴露高层工具，避免 Agent 乱点：

```text
observe
prepare_message
verify_ready_to_send
confirm_send
run_plan_dry
```

不优先暴露：

```text
keyboard_type
press_enter_to_send
raw_mouse_click
```

## V2 验收标准

### 必过测试

```bash
node tests/smoke.cjs
node tests/window.test.cjs
node tests/safety.test.cjs
node tests/profile.test.cjs
node src/cli.cjs prepare-message wechat "测试联系人" "测试内容" --dry-run
node src/adapters/codex-mcp.cjs --self-test
```

### 人工实操验收（不发送）

1. 打开微信。
2. 运行 prepare-only 计划。
3. 系统只做到输入框填好消息并截图。
4. 返回 `ready_to_send` 证据包。
5. 不点击发送。

## V2 禁止事项

- 禁止自动发送真实消息。
- 禁止默认使用 Enter 发送。
- 禁止旧截图定位后点击。
- 禁止没有证据包就 confirm_send。
- 禁止为了测试去杀进程/重启 OpenClaw。

## DeepSeek 执行任务拆分建议

### Task A：修 Window/UIA 基础

- 修 `listWindows` 稳定返回窗口。
- 增加 `getForegroundWindow()`。
- 增加窗口 rect。
- 修 UIA dump，输出结构化错误。
- 写 `tests/window.test.cjs`。

### Task B：Profile + Resolver

- 新增 `profile.cjs`。
- 新增 `resolver.cjs`。
- 增强 `profiles/wechat.json`。
- 写 `tests/profile.test.cjs`。

### Task C：Verifier + Evidence

- 新增 `evidence.cjs`。
- 新增 `verifier.cjs`。
- 增强 `verifyBeforeSend`。
- 写 `tests/safety.test.cjs`。

### Task D：Prepare Message Dry Run

- 新增 `prepareMessage()`。
- CLI 增加 `prepare-message`。
- MCP 增加 `prepare_message` dry-run。
- 示例只做到 ready_to_send，不发送。

## 当前推荐推进顺序

```text
先 Task A → 再 Task B → 再 Task C → 最后 Task D
```

理由：窗口/前景状态不稳，后面所有任务都不可信。
