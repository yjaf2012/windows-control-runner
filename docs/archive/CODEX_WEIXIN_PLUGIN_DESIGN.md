# Codex Weixin Plugin — 独立版设计

> 目标：设计一套可以单独装进 Codex 使用的微信插件。它不依赖 OpenClaw 运行，不走 OpenClaw channel/gateway；但可以复用 openclaw-weixin-dist 中已经验证过的 Weixin iLink API 协议和实现经验。

## 结论

OpenClaw 微信插件不能原样安装到 Codex，但可以做一个独立 Codex 插件：

```text
codex-weixin-plugin
├─ .codex-plugin/plugin.json
├─ .mcp.json
├─ server.cjs / dist/server.js
├─ src/weixin/*
├─ skills/weixin/SKILL.md
└─ state/accounts/*.json
```

Codex 通过 MCP 调用插件工具；插件自己负责扫码登录、保存 token、拉消息、发消息。

## 为什么不能直接装 OpenClaw 微信插件

本地证据：

- `openclaw-weixin-dist/openclaw.plugin.json` 是 OpenClaw channel 插件格式：

```json
{
  "id": "openclaw-weixin",
  "channels": ["openclaw-weixin"],
  "channelConfigs": { ... }
}
```

- `openclaw-weixin-dist/package.json` 依赖 OpenClaw 扩展字段：

```json
"openclaw": {
  "extensions": ["./index.ts"],
  "runtimeExtensions": ["./dist/index.js"],
  "channel": { "id": "openclaw-weixin" }
}
```

Codex 插件识别的是 `.codex-plugin/plugin.json` + `.mcp.json`，不识别 OpenClaw channel/runtimeExtensions。

## 可复用资产

从 `openclaw-weixin-dist` 可复用/迁移：

| 资产 | 可复用程度 | 说明 |
|---|---:|---|
| `src/api/api.ts` | 高 | iLink HTTP API：getUpdates/sendMessage/getConfig/notifyStart/notifyStop |
| `src/api/types.ts` | 高 | WeixinMessage/SendMessageReq/GetUpdatesResp 等协议类型 |
| `src/auth/login-qr.ts` | 高 | 二维码登录：get_bot_qrcode/get_qrcode_status |
| `src/auth/accounts.ts` | 中 | token/baseUrl/accountId 存储逻辑需要去掉 OpenClaw SDK 依赖 |
| `src/messaging/send.ts` | 高 | build/send text/image/file 逻辑可复用 |
| `src/media/*`, `src/cdn/*` | 中 | 媒体能力 V2 后再搬 |
| `src/messaging/process-message.ts` | 低 | 强依赖 OpenClaw runtime/routing，不能直接用 |
| `channel.ts`, `runtime.ts` | 低 | OpenClaw 专属，不搬 |

## 插件定位

这不是“电脑操控微信”，而是“微信 iLink API 插件”。

与 Windows Computer Use Core 的关系：

```text
Codex Weixin Plugin       = API 级微信收发
Windows Computer Use Core = 桌面级微信/QQ 操控
```

两者互补：

- API 插件适合稳定收发消息、拉取更新。
- Computer Use Core 适合桌面软件、没有 API 的场景。

## 目标架构

```text
Codex
  ↓ MCP JSON-RPC stdio
codex-weixin-plugin/server
  ├─ tools/list
  ├─ tools/call
  ├─ auth/login-qr
  ├─ accounts store
  ├─ getUpdates long-poll
  ├─ sendMessage
  └─ safety gate
      ├─ prepare_send
      └─ confirm_send
```

## 目录结构

```text
codex-weixin-plugin/
  .codex-plugin/
    plugin.json
  .mcp.json
  package.json
  README.md
  INSTALL.md
  SECURITY.md
  src/
    server.cjs                 # MCP stdio server
    config.cjs                 # 配置读取
    state.cjs                  # token/account/sync_buf/context_token 存储
    safety.cjs                 # prepare/confirm 发送门禁
    weixin/
      api.cjs                  # apiGet/apiPost/getUpdates/sendMessage/getConfig
      types.cjs                # 常量与构造函数
      login-qr.cjs             # startLogin/waitLogin
      accounts.cjs             # list/save/load/clear account
      send.cjs                 # buildTextMessage/sendText
      updates.cjs              # poll once / normalize messages
    tools/
      auth.cjs                 # MCP tools: login_start/login_wait/list_accounts
      messaging.cjs            # get_updates/prepare_send/confirm_send
  skills/
    weixin/
      SKILL.md
  state/
    accounts/
    sync/
    prepared/
  tests/
    smoke.cjs
    safety.test.cjs
```

## Codex 插件清单

### `.codex-plugin/plugin.json`

```json
{
  "name": "weixin",
  "version": "0.1.0",
  "description": "Weixin MCP plugin for Codex: QR login, receive updates, and safe message sending.",
  "author": { "name": "Local" },
  "license": "MIT",
  "keywords": ["weixin", "wechat", "mcp", "messaging"],
  "skills": "./skills/",
  "mcpServers": "./.mcp.json",
  "interface": {
    "displayName": "Weixin",
    "shortDescription": "Use Weixin from Codex with safe send confirmation",
    "longDescription": "Connect Codex to Weixin via QR login and MCP tools. Sending is gated by prepare/confirm safety checks.",
    "developerName": "Local",
    "category": "Productivity",
    "capabilities": ["Read", "Write", "Interactive"],
    "defaultPrompt": ["Check my latest Weixin messages", "Prepare a Weixin reply"],
    "brandColor": "#07C160"
  }
}
```

### `.mcp.json`

```json
{
  "mcpServers": {
    "weixin": {
      "command": "node",
      "args": ["./src/server.cjs"],
      "env": {
        "CODEX_WEIXIN_HOME": "${PLUGIN_ROOT}/state"
      }
    }
  }
}
```

> 注：实际 Codex 是否支持 `${PLUGIN_ROOT}` 变量需要实测；如果不支持，安装脚本生成绝对路径 `.mcp.json`。

## MCP 工具设计

### 账号/登录

```text
weixin_login_start
weixin_login_wait
weixin_accounts_list
weixin_account_status
weixin_account_clear
```

#### `weixin_login_start`

输入：

```json
{
  "accountAlias": "default",
  "force": false
}
```

输出：

```json
{
  "sessionKey": "...",
  "qrcodeUrl": "https://...",
  "message": "请用手机微信扫码"
}
```

#### `weixin_login_wait`

输入：

```json
{
  "sessionKey": "...",
  "timeoutMs": 480000
}
```

输出：

```json
{
  "connected": true,
  "accountId": "...",
  "baseUrl": "https://...",
  "userId": "..."
}
```

成功后保存：

```text
state/accounts/<accountId>.json
```

包含：

```json
{
  "token": "...",
  "baseUrl": "...",
  "userId": "...",
  "savedAt": "..."
}
```

### 收消息

```text
weixin_get_updates
weixin_recent_messages
```

#### `weixin_get_updates`

输入：

```json
{
  "accountId": "default-or-id",
  "timeoutMs": 35000,
  "limit": 20
}
```

行为：

- 读取 account token/baseUrl。
- 读取并提交 `get_updates_buf`。
- 保存服务端返回的新 `get_updates_buf`。
- 归一化消息为 Codex 友好格式。

输出：

```json
{
  "messages": [
    {
      "messageId": "...",
      "fromUserId": "...",
      "sessionId": "...",
      "text": "...",
      "contextToken": "...",
      "createTimeMs": 123
    }
  ],
  "syncUpdated": true
}
```

### 发消息：必须 prepare/confirm 两段式

```text
weixin_prepare_send
weixin_confirm_send
weixin_cancel_prepared_send
```

#### `weixin_prepare_send`

输入：

```json
{
  "accountId": "...",
  "toUserId": "...",
  "text": "...",
  "contextToken": "...",
  "reason": "reply to user request"
}
```

输出：

```json
{
  "preparedId": "ps_...",
  "risk": "high",
  "preview": {
    "toUserId": "...",
    "text": "...",
    "textLength": 12,
    "contextTokenPresent": true
  },
  "requiresConfirmation": true
}
```

只落盘，不发送：

```text
state/prepared/<preparedId>.json
```

#### `weixin_confirm_send`

输入：

```json
{
  "preparedId": "ps_...",
  "confirmed": true
}
```

行为：

- 必须 `confirmed === true`。
- prepared 未过期。
- `toUserId` 和 `text` 与 prepared 文件一致。
- 调用 `sendMessage`。
- 发送后删除/标记 prepared。

输出：

```json
{
  "ok": true,
  "messageId": "codex-weixin-..."
}
```

## 安全策略

1. 默认不提供“一步发送”工具。
2. 所有发送都必须 prepare + confirm。
3. `confirm_send` 必须引用 preparedId，不能直接传新 text。
4. prepared 默认 10 分钟过期。
5. 日志中 token、Authorization、qrcode 均脱敏。
6. `get_updates` 可读消息，默认 limit，不无限轮询。
7. 不自动常驻后台轮询；Codex 主动调用才拉取。
8. 不共享 OpenClaw 的 token 文件，避免两个系统互相污染。

## 状态存储

默认：

```text
%USERPROFILE%\.codex\plugins\weixin\state
```

或者：

```text
CODEX_WEIXIN_HOME
```

文件：

```text
state/accounts/index.json
state/accounts/<accountId>.json
state/sync/<accountId>.json
state/prepared/<preparedId>.json
state/messages/<accountId>.jsonl
```

## 实现阶段

### V0：协议与登录可用

- 插件结构生成。
- MCP server 自检。
- login_start/login_wait 可扫二维码并保存账号。
- accounts_list 可列账号。

验收：

```bash
node src/server.cjs --self-test
node tests/smoke.cjs
```

### V1：收消息可用

- get_updates 可拉消息。
- sync_buf 持久化。
- recent_messages 返回最近消息。

验收：

```text
扫码登录后，能拉到微信消息文本和 contextToken。
```

### V2：安全发送可用

- prepare_send 生成 preparedId。
- confirm_send 才发送。
- 发送文本消息成功。

验收：

```text
prepare 不发送；confirm 后真实发送一条测试消息。
```

### V3：媒体与体验

- 图片/文件发送。
- QR 二维码本地图片/控制台显示。
- Codex marketplace 安装包。

## 风险点

| 风险 | 处理 |
|---|---|
| iLink API 变动 | 复用 openclaw-weixin-dist 的接口字段，先保持最小文本能力 |
| 登录二维码需要配对码 | 搬 `need_verifycode` 流程，MCP 需要提供 submit_verify_code 工具或 wait 工具返回 need_code |
| Codex MCP 环境路径变量不确定 | 安装脚本生成绝对路径 `.mcp.json` |
| 双系统同时登录冲突 | Codex 独立 token store，不读 OpenClaw token |
| 误发消息 | prepare/confirm 两段式，无一步发送工具 |

## 与 OpenClaw 微信插件的边界

- 不直接 import `openclaw/plugin-sdk/*`。
- 不使用 OpenClaw channel runtime。
- 不复用 OpenClaw 状态目录。
- 只迁移纯 Weixin API 逻辑。

## 推荐下一步

先做 Codex Weixin Plugin V0：

```text
插件骨架 + MCP server + QR 登录 + account store + self-test
```

不要一上来做媒体和自动轮询。确认登录链路能独立跑通后，再做 get_updates 和 prepare/confirm send。
