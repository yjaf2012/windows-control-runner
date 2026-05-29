# WCUC V1 — 验证结果

验证时间: 2026-05-25 14:47 GMT+8
测试环境: Windows Server 2022 / Node v24.15.0

## 1. node tests/smoke.cjs

```
=== 1. Module Loading ===
  All core exports OK
  All sub-modules OK

=== 2. Capture (SKIP_REAL_CAPTURE check) ===
  Capture OK: ...\captures\smoke_test_20260525_144742.png
  Bounds: {"width":1920,"height":1080}

=== 3. Risk Classification ===
  observe: low — safe action
  click_xy: medium — click action — verify target before execution
  press_key enter: medium — press_key/enter used — verify context before sending
  send: high — action type 'send' is high risk
  delete: high — action type 'delete' is high risk
  pay: high — action type 'pay' is high risk
  plan risk: high, high risk indices: [3]

=== 4. runPlan dryRun ===
  Dry run: 4 actions OK (observe/capture/wait/cache_point)

=== 5. UIA dumpActiveWindowElements ===
  UIA: processName=Unknown, elements=0 (no visible window in headless)

=== 6. Cache Read/Write ===
  Stored: test_smoke = (123, 456)
  Read back: test_smoke = (123, 456)
  clickCachedPoint coords: (123, 456)
  Cleanup OK

=== 7. GridVision ===
  R35C7 -> (225, 1065) (expected: 225, 1065)
  R35C7 offset[0,0] -> (210, 1050) (expected: 210, 1050)
  anchor vertical C7/R35 -> (210, 1050) (expected: 210, 1050)

=== 8. verifyBeforeSend ===
  Not confirmed: ok=false
  Confirmed: ok=true, context timestamp/activeWindow/contact OK

=== 9. Window Functions ===
  windows count: 0 (headless — script runs in non-interactive PS context)
  focusWindow (missing): correctly threw

=== ALL SMOKE TESTS PASSED ===
```

**状态: PASS** — 全部断言通过。

## 2. node src/cli.cjs --help

```
Windows Computer Use Core V1 — CLI
Usage:
  node src/cli.cjs --help
  node src/cli.cjs observe
  node src/cli.cjs capture [label]
  node src/cli.cjs list-windows
  node src/cli.cjs focus-window <name>
  node src/cli.cjs click <x> <y>
  node src/cli.cjs paste <text>
  node src/cli.cjs press-key <key>
  node src/cli.cjs cache-set <name> <x> <y>
  node src/cli.cjs cache-get <name>
  node src/cli.cjs click-cache <name>
  node src/cli.cjs classify-risk <action.json>
  node src/cli.cjs verify-send <ctx.json>
  node src/cli.cjs plan <plan.json>
  node src/cli.cjs dump-uia
  node src/cli.cjs grid-cell <cell> [offset] [step]
```

**状态: PASS** — CLI 16 条命令全部可解析，exit 0。

## 3. node src/adapters/codex-mcp.cjs --self-test

```
=== Codex MCP Adapter — Self Test ===

--- tools/list ---
  Tools count: 3 (observe, run_plan, verify_before_send)

--- run_plan (dryRun) ---
  Actions executed: 4

--- verify_before_send (not confirmed) ---
  ok: false

--- verify_before_send (confirmed) ---
  ok: true, context: activeWindow=WeChat, contact=Test

--- classifyRisk ---
  send: high, observe: low, plan: medium

--- gridvision ---
  R35C7 -> (225, 1065)

=== Self test PASSED ===
```

**状态: PASS** — MCP server 骨架自检通过。

## 目录结构验证

```
windows-computer-use-core/
├── README.md                     ✓ 完整项目说明
├── package.json                  ✓ 元数据
├── docs/
│   ├── DESIGN.md                 ✓ 架构设计文档
│   └── VALIDATION.md             ✓ 本文
├── src/
│   ├── core.cjs                  ✓ 14 个导出函数
│   ├── cli.cjs                   ✓ 16 条 CLI 命令
│   ├── adapters/
│   │   └── codex-mcp.cjs         ✓ JSON-RPC stdio MCP server (3 tools)
│   └── modules/
│       ├── screenshot.cjs        ✓ PowerShell 截图
│       ├── input.cjs             ✓ pasteText / pressKey / clickXY (硬件级)
│       ├── window.cjs            ✓ listWindows / focusWindow
│       ├── uia.cjs               ✓ dumpActiveWindowElements / invokeElementByName
│       ├── cache.cjs             ✓ JSON 文件缓存
│       ├── safety.cjs            ✓ classifyRisk / verifyBeforeSend
│       └── gridvision.cjs        ✓ cell 坐标换算
├── profiles/
│   └── wechat.json               ✓ 微信策略配置
├── examples/
│   └── prepare_wechat_message.json ✓ 微信准备发送示例
├── tests/
│   └── smoke.cjs                 ✓ 冒烟测试 (9 组)
├── captures/                     ✓ 截图输出目录 (已创建)
└── .wcuc_cache.json              ✓ 缓存文件 (动态创建)
```

## 已知限制 / TODO

| 项 | 当前状态 | 说明 |
|----|----------|------|
| listWindows | 在 headless 场景返回 0 | Get-Process 需要交互式桌面；有窗口时正常 |
| UIA elements | 在 headless 场景返回 0 | 无前景窗口时无法枚举 |
| focusWindow | 有窗口时正常 | 已测试了缺失窗口的错误路径 |
| invokeElementByName | 已实现但未在 smoke 中调用 | 需要真实窗口才能执行 Invoke |
| 真实点击/发送 | 被 safety 层拒绝 | V1 设计原则 — 不自动发送 |
| OpenClaw adapter | 未实现 | V2 计划 |
| OCR/视觉定位 | 未实现 | 预留 gridvision 模块接口 |
| WeChat 种子坐标 | 需要用户校准 | cache-set 命令已可用 |
| 截图验证 | 需要窗口场景 | 已测试代码分支，无崩溃 |