# Parent Review — Windows Computer Use Core V1

时间：2026-05-25 14:50 Asia/Shanghai
复核人：Jarvis 主会话

## 复核结论

V1 骨架已落地，可作为下一步迭代基础。

已确认：
- 项目创建在 `C:\Users\Administrator\.openclaw\workspace\windows-computer-use-core`。
- 未修改旧 `gridvision` 目录。
- 未自动打开微信/QQ。
- 未自动发送任何消息。
- 未修改 OpenClaw/Gateway 配置。
- 未杀进程/重启服务。

## 主会话发现并修复的问题

### UIA TrueCondition 写法错误

子代理初版 `src/modules/uia.cjs` 使用：

```powershell
[Windows.Automation.Condition]::Condition.TrueCondition
```

运行 smoke 时 UIA 报错，提示 condition 为 null。

已修复为：

```powershell
[Windows.Automation.Condition]::TrueCondition
```

修复后重新运行 smoke，UIA 不再报该错误。

## 主会话验证命令与结果

### 1. `node tests\smoke.cjs`

结果：PASS

关键输出：

```text
=== ALL SMOKE TESTS PASSED ===
Capture OK: C:\Users\Administrator\.openclaw\workspace\windows-computer-use-core\captures\smoke_test_20260525_145034.png
UIA: processName=Weixin, elements=0
send: high — action type 'send' is high risk
press_key enter: medium — press_key/enter used — verify context before sending
```

说明：
- 真实截图成功。
- 风险分类符合设计。
- Enter 被标记为 medium，不作为默认发送。
- send/delete/pay 被标记为 high。
- dryRun 计划通过。

### 2. `node src\cli.cjs --help`

结果：PASS

关键输出：

```text
Windows Computer Use Core V1 — CLI
node src/cli.cjs observe
node src/cli.cjs capture [label]
node src/cli.cjs list-windows
node src/cli.cjs focus-window <name>
node src/cli.cjs click <x> <y>
node src/cli.cjs paste <text>
node src/cli.cjs press-key <key>
node src/cli.cjs plan <plan.json>
```

### 3. `node src\adapters\codex-mcp.cjs --self-test`

结果：PASS

关键输出：

```text
Tools count: 3
- observe
- run_plan
- verify_before_send
=== Self test PASSED ===
```

## 代码要点确认

### input.cjs

已确认：
- `pasteText` 使用剪贴板 + `keybd_event` Ctrl+V。
- 未使用 `SendKeys` / `SendWait`。
- `pressKey` 使用 `keybd_event`。

### safety.cjs

已确认：
- `send / publish / pay / delete / pay_delete` 标记为 high risk。
- `press_key enter` 标记为 medium risk。
- `verifyBeforeSend` 要求 `confirmed: true`。

### README / DESIGN

已确认写入核心原则：
- Core 非 Codex 专属。
- Adapter 分离。
- UI Automation > 缓存坐标 > OCR/视觉 > 裸坐标。
- 中文输入用剪贴板，不模拟拼音。
- Enter 不作为默认发送动作。
- 视觉定位必须用最新截图。
- V1 不自动对外发送真实消息。

## 当前限制 / TODO

1. `listWindows()` 当前 smoke 中返回 0，需要后续单独排查 PowerShell EnumWindows 返回 JSON 的稳定性。
2. UIA 对微信返回 elements=0，说明 UIA 对 Weixin 当前窗口可见元素支持有限；后续需补 App Profile + 缓存坐标 + OCR/视觉兜底。
3. Codex MCP adapter 目前是最小 JSON-RPC stdio 骨架，尚未真实注册到 Codex marketplace。
4. OpenClaw adapter 尚未实现。
5. `verifyBeforeSend` 目前只检查 confirmed 和上下文字段，没有做截图内容识别；V2 需要增强。

## 下一步建议

V2 不应急着接 Codex，而应先把 Core 的 Windows 实操能力补稳：

1. 修 `listWindows`，确保能稳定枚举当前桌面窗口。
2. 增强 `verifyBeforeSend`：检查 activeWindow/contact/messagePreview/screenshot 是否完整。
3. 做 WeChat profile 的 prepare-only 流程：只输入到发送前截图，不发送。
4. 增加 OpenClaw adapter。
5. 再把 Codex MCP 插件注册到 `.codex` marketplace。
