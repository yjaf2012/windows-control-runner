# DeepSeek Task — Codex Weixin Plugin V0

## 目标

实现一套独立 Codex 微信插件 V0：插件骨架 + MCP server + QR 登录接口骨架 + account store + self-test。

注意：V0 不真实发送消息，不做媒体，不做常驻轮询。重点是确认 Codex 插件结构和 Weixin iLink 登录协议可以独立承载。

## 工作目录

```text
C:\Users\Administrator\.openclaw\workspace\codex-weixin-plugin
```

如果不存在则创建。不要修改 OpenClaw 微信插件目录。

## 必须阅读

- `C:\Users\Administrator\.openclaw\workspace\windows-computer-use-core\docs\CODEX_WEIXIN_PLUGIN_DESIGN.md`
- `C:\Users\Administrator\.openclaw\workspace\openclaw-weixin-dist\src\api\api.ts`
- `C:\Users\Administrator\.openclaw\workspace\openclaw-weixin-dist\src\api\types.ts`
- `C:\Users\Administrator\.openclaw\workspace\openclaw-weixin-dist\src\auth\login-qr.ts`
- `C:\Users\Administrator\.openclaw\workspace\openclaw-weixin-dist\src\messaging\send.ts`
- `C:\Users\Administrator\.codex\skills\.system\plugin-creator\references\plugin-json-spec.md`

## 目录结构

创建：

```text
codex-weixin-plugin/
  .codex-plugin/plugin.json
  .mcp.json
  package.json
  README.md
  INSTALL.md
  SECURITY.md
  src/server.cjs
  src/config.cjs
  src/state.cjs
  src/safety.cjs
  src/weixin/api.cjs
  src/weixin/types.cjs
  src/weixin/login-qr.cjs
  src/weixin/accounts.cjs
  src/weixin/send.cjs
  src/weixin/updates.cjs
  src/tools/auth.cjs
  src/tools/messaging.cjs
  skills/weixin/SKILL.md
  tests/smoke.cjs
  tests/safety.test.cjs
```

## V0 功能要求

### 1. Codex 插件清单

`.codex-plugin/plugin.json` 必须使用 Codex 格式：

- name: `weixin`
- version: `0.1.0`
- skills: `./skills/`
- mcpServers: `./.mcp.json`
- interface 字段完整

`.mcp.json`：

```json
{
  "mcpServers": {
    "weixin": {
      "command": "node",
      "args": ["./src/server.cjs"]
    }
  }
}
```

### 2. MCP Server

`src/server.cjs` 实现 JSON-RPC stdio：

- `tools/list`
- `tools/call`
- `ping`
- `--self-test`

V0 暴露工具：

```text
weixin_login_start
weixin_login_wait
weixin_accounts_list
weixin_account_status
weixin_prepare_send
weixin_confirm_send
```

其中：
- login_start/login_wait 可以先实现真实 HTTP 逻辑，但 self-test 不调用外网。
- prepare_send/confirm_send V0 只走安全门禁，不真实发送。

### 3. Weixin API 最小迁移

`src/weixin/api.cjs`：

- `apiGetFetch`
- `apiPostFetch`
- `getUpdates`
- `sendMessage`

注意：V0 可以先写完整函数，但 tests 不外网调用。

`src/weixin/login-qr.cjs`：

- `startLoginWithQr({ accountAlias, force })`
- `waitForLogin({ sessionKey, timeoutMs })`

从 openclaw-weixin-dist 迁移逻辑，但移除 OpenClaw SDK 依赖。

### 4. 状态存储

`src/state.cjs`：

默认 state dir：

```text
process.env.CODEX_WEIXIN_HOME || %USERPROFILE%\.codex\plugins\weixin\state
```

导出：

```js
resolveStateDir()
readJson(file, fallback)
writeJson(file, data)
```

`src/weixin/accounts.cjs`：

```js
listAccounts()
saveAccount(accountId, data)
loadAccount(accountId)
clearAccount(accountId)
```

不要读取 OpenClaw 状态目录。

### 5. 安全发送门禁

`src/safety.cjs`：

```js
prepareSend({ accountId, toUserId, text, contextToken, reason })
confirmSend({ preparedId, confirmed })
cancelPreparedSend({ preparedId })
```

V0 confirmSend 不真实调用 sendMessage，只返回：

```json
{ "ok": true, "dryRun": true, "wouldSend": ... }
```

规则：

- prepare 必须保存 prepared 文件。
- confirm 必须 `confirmed === true`。
- confirm 不能传新的 text。
- prepared 默认 10 分钟过期。

### 6. Skill 文档

`skills/weixin/SKILL.md` 写明：

- 先 login_start/login_wait。
- 拉消息后才能回复。
- 发送必须 prepare_send → 用户确认 → confirm_send。
- 不存在一步发送。

## 测试要求

`tests/smoke.cjs`：

- 加载 server/tools。
- tools/list 返回 6 个工具。
- ping 正常。
- account store 写读删。
- prepare_send 生成 preparedId。
- confirm_send 未 confirmed 拒绝。
- confirm_send confirmed 返回 dryRun true。

`tests/safety.test.cjs`：

- prepared 过期测试。
- confirm 不能改 text。
- 缺 toUserId/text 拒绝。

## 验证命令

必须运行：

```bash
node tests/smoke.cjs
node tests/safety.test.cjs
node src/server.cjs --self-test
```

写入：

```text
docs/VALIDATION.md
```

## 禁止事项

- V0 不真实发送微信消息。
- 不修改 OpenClaw 微信插件。
- 不读取 OpenClaw token。
- 不修改 Codex 全局配置。
- 不自动联网测试登录；登录函数可实现，但 tests/self-test 不调用外网。
- 不杀进程/重启服务。

## 汇报格式

完成后汇报：

```text
- 创建文件
- 实现工具
- 验证结果
- 距离真实可用还差什么
```
