# Windows Computer Use Core V1 — 设计文档

> Windows Computer Use Core V1（以下简称 WCUC V1）是对 GridVision 实验项目的正式重构，设计为**通用 Windows 桌面操控底座**，而不是某个特定 MCP / Codex / 助手的专属插件。

## 架构总览

```
               ┌─────────────┐
               │  CLI (shell) │
               ├─────────────┤
               │ Codex MCP    │  ← JSON-RPC stdio adapter
               ├─────────────┤
               │ OpenClaw...  │  ← 未来接入
               └──────┬──────┘
                      │ same API
               ┌──────┴──────┐
               │   core.cjs   │  ← 统一入口
               └──────┬──────┘
          ┌───────────┼───────────┐
          │           │           │
   ┌──────┴──┐ ┌──────┴──┐ ┌─────┴──────┐
   │ modules  │ │  cache   │ │  safety    │
   │(screenshot│ │ (JSON)   │ │ (risk cls) │
   │ input     │ │          │ │ verify     │
   │ window    │ │          │ └────────────┘
   │ uia       │ │          │
   │ gridvision│ │          │
   └───────────┘ └──────────┘
```

## 核心原则

1. **Core 不是某个适配器的专属插件** — 所有对外能力通过同一组 `core.cjs` 导出函数提供，CLI / Codex MCP / OpenClaw 只做 shell 或 stdio 包装。
2. **Adapter 分离** — 每个 adapter 独立进程，只依赖 core.cjs。不反向依赖。新增 adapter（如 OpenClaw 插件）不改 core 代码。
3. **操作优先级**：UI Automation > App Profile（缓存坐标）> OCR / 视觉定位 > 裸坐标。优先使用 UIA 而非视觉。
4. **中文输入默认剪贴板**：`pasteText` 将文本写入剪贴板 + 硬件级 Ctrl+V（`keybd_event` / `SendInput`），绝不模拟拼音输入法。
5. **Enter 不作为默认发送动作**：发送/发布/付款/删除等高风险动作必须经过 `verifyBeforeSend`，用户确认后执行。Enter 只用于对话框确认、换行等常规场景。
6. **视觉点击前必须使用新截图**：每次视觉推理定位必须使用带时间戳的最新截图。禁止使用缓存截图。
7. **V1 只允许做到"准备发送/发送前确认"** — 接收 `send` 指令时，只完成内容确认和截图验证，不自动对外发送真实消息。`send` 模式须用户人工确认后方可执行。

## 模块职责

| 模块 | 职责 |
|------|------|
| `screenshot.cjs` | PowerShell System.Drawing CopyFromScreen 全屏截图 |
| `input.cjs` | pasteText（剪贴板 + Ctrl+V）、pressKey、clickXY |
| `window.cjs` | listWindows、focusWindow（EnumWindows / SetForegroundWindow） |
| `uia.cjs` | dumpActiveWindowElements、invokeElementByName |
| `cache.cjs` | JSON 文件缓存坐标点 |
| `safety.cjs` | classifyRisk、verifyBeforeSend |
| `gridvision.cjs` | 网格换算、cell 坐标转换（兼容 GridVision） |

## 数据流

```
用户 → Adapter(CLI/MCP) → core.runPlan([actions]) → safety.classifyRisk
                                                      ↓ 低风险/已确认
                                                      → 逐 action 执行
                                                      → observe/capture
                                                      → clickXY/pasteText/...
                                                      → verifyBeforeSend 拦截
```

## 安全设计

- `classifyRisk(actionOrPlan)` — 识别 `send / publish / pay / delete` 类型为 `high_risk`。
- `verifyBeforeSend(ctx)` — 要求 `ctx.confirmed === true`，并提供 activeWindow / title / contact / messagePreview / 截图路径供外层确认。
- `runPlan` 遇到 high_risk 且未确认则抛出异常，停止执行。