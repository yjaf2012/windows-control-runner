# DeepSeek Task B — Windows Computer Use Core: Profile + Resolver

## 背景

项目：

```text
C:\Users\Administrator\.openclaw\workspace\windows-computer-use-core
```

当前已完成：

- V1 Core 骨架。
- Task A Window/UIA 基础。
- `window.cjs`：`listWindows()`、`getForegroundWindow()`、`focusWindow()`。
- `uia.cjs`：`dumpActiveWindowElements()`、`findElementByName()`、`invokeElementByName()`。
- 已验证：`node tests\window.test.cjs`、`node tests\smoke.cjs`、`node src\cli.cjs --help` 曾通过。

本任务目标：实现 **Profile + Resolver**，让 Core 不再只是裸点击/裸按键，而是能根据应用 profile 解析语义目标。

必须保持原则：

- **Enter 不作为默认发送。**
- `SendInput` / `keybd_event` 只能作为底层输入，不等于可靠发送。
- 中文输入默认剪贴板 + 硬件 Ctrl+V。
- 发送/发布/付款/删除等高风险动作必须 verify/confirm。
- 本任务不做真实发送，不启动微信，不重启/杀进程。

## 只允许修改范围

允许修改/新增：

```text
src/modules/profile.cjs
src/modules/resolver.cjs
src/core.cjs
src/cli.cjs
profiles/wechat.json
profiles/qq.json
tests/profile.test.cjs
tests/smoke.cjs   # 如需补充 smoke，必须保持原测试通过
README.md / docs/*.md # 如需记录
```

禁止：

```text
不要修改 OpenClaw/Gateway 配置
不要修改 Codex 配置
不要安装插件
不要自动发送微信/QQ
不要写任何守护进程/启动器
不要杀进程/重启服务
```

## 必须先读

```text
src/core.cjs
src/modules/window.cjs
src/modules/uia.cjs
src/modules/input.cjs
src/modules/cache.cjs
src/modules/safety.cjs
profiles/wechat.json
docs/V2_DESIGN.md
tests/window.test.cjs
tests/smoke.cjs
```

## 要实现的能力

### 1. 新增 `src/modules/profile.cjs`

导出：

```js
listProfiles()
loadProfile(appId)
matchProfile(observationOrWindow)
validateProfile(profile)
getTargetSpec(appId, targetName)
```

要求：

- profiles 存在于项目根目录 `profiles/*.json`。
- `loadProfile('wechat')` 读取 `profiles/wechat.json`。
- `matchProfile()` 可根据 observation 或 foregroundWindow 匹配 profile。
- 匹配字段支持：
  - `windowMatch.processNames`
  - `windowMatch.titleIncludes`
  - `windowMatch.classNames` 可预留但不强制。
- 返回结构示例：

```js
{
  matched: true,
  appId: 'wechat',
  profile,
  score: 0.8,
  reasons: ['processName includes Weixin']
}
```

- 未匹配返回：

```js
{ matched: false, appId: null, profile: null, score: 0, reasons: [] }
```

- `validateProfile()` 至少检查：
  - `appId` 非空。
  - `windowMatch` 存在。
  - `targets` 是 object。
  - `inputPolicy.enterAsSend !== true`，如果 profile 把 enterAsSend 设成 true，必须返回 invalid。

### 2. 新增 `src/modules/resolver.cjs`

导出：

```js
resolveTarget(targetSpec, observation, opts)
resolveTargetByName(appId, targetName, observation, opts)
clickResolvedTarget(resolved, opts)
```

解析优先级：

```text
UIA element
→ profile cache point
→ explicit xy
→ unresolved
```

本任务不强制 OCR/GridVision 真接入，但要预留返回字段。

`targetSpec` 示例：

```json
{
  "name": "send_button",
  "risk": "high",
  "uia": [
    { "nameIncludes": ["发送", "Send"], "controlTypes": ["按钮", "button"] }
  ],
  "cacheKeys": ["wechat.send"],
  "xy": { "x": 100, "y": 100 }
}
```

返回结构：

```js
{
  ok: true,
  resolved: true,
  method: 'uia' | 'cache' | 'xy' | 'unresolved',
  risk: 'low' | 'medium' | 'high',
  targetName: 'send_button',
  element: { ... } | null,
  point: { x, y, source } | null,
  confidence: 0.0,
  reason: '...'
}
```

UIA 匹配要求：

- 使用 observation.uia.elements 优先，不要每次都重新 dump UIA。
- 支持 `nameIncludes`、`idIncludes`、`controlTypes`。
- 如果 observation 没有 uia，再可调用 `uia.dumpActiveWindowElements()` 作为 fallback。
- 匹配时不能只看 name，AutomationId 也要支持。

Cache 匹配要求：

- 读取 `cache.getPoint(cacheKey)`。
- 如果 cache 点存在，返回 `method: 'cache'`、`confidence` 低于 UIA。
- 不要直接点击，只 resolve。

XY 要求：

- 只有 targetSpec 显式提供 `xy` 才使用。
- XY 默认 `risk: medium`，如果 targetSpec 本身 high，则保持 high。

`clickResolvedTarget()` 要求：

- `method === 'uia'`：优先点击元素中心点，而不是直接 invoke；因为部分 UIA Invoke 不稳定。返回 clickXY 结果即可。
- `method === 'cache' | 'xy'`：点击 point。
- 如果 `risk === 'high'` 且 `opts.confirmed !== true`，必须拒绝点击。
- 禁止为 send_button 自动 bypass confirm。

### 3. 增强 `profiles/wechat.json`

必须包含：

```json
{
  "appId": "wechat",
  "displayName": "WeChat / 微信",
  "windowMatch": {
    "processNames": ["Weixin", "WeChat", "WeChatAppEx"],
    "titleIncludes": ["微信", "WeChat"]
  },
  "inputPolicy": {
    "text": "clipboard_ctrl_v",
    "enterAsSend": false
  },
  "targets": {
    "search_box": {...},
    "message_input": {...},
    "send_button": {...}
  },
  "riskPolicy": {
    "send_button": "high",
    "press_enter": "medium"
  }
}
```

注意：

- `send_button.risk` 必须是 `high`。
- 不要写任何默认 Enter 发送策略。
- cacheKeys 使用：
  - `wechat.search`
  - `wechat.input`
  - `wechat.send`

### 4. 新增 `profiles/qq.json`

最小 profile 即可，结构同 wechat：

- `appId: qq`
- `windowMatch.processNames`: `QQ`, `TIM`, `QQNT`
- `inputPolicy.enterAsSend: false`
- `targets.message_input`、`targets.send_button`
- send_button high risk

### 5. 增强 `src/core.cjs`

新增导出：

```js
listProfiles
loadProfile
matchProfile
resolveTarget
resolveTargetByName
clickResolvedTarget
```

`observe()` 返回中新增：

```js
profileMatch
```

但要保证旧字段不破坏：

```js
screenshot
uia
foregroundWindow
windowsCount
timestamp
```

### 6. 增强 `src/cli.cjs`

新增命令：

```bash
node src/cli.cjs profiles
node src/cli.cjs profile-match
node src/cli.cjs resolve-target wechat send_button
node src/cli.cjs resolve-target wechat send_button --json
```

要求：

- `--json` 输出 JSON。
- 默认 human-readable。
- 不要执行点击，只 resolve。

### 7. 新增 `tests/profile.test.cjs`

覆盖：

- loadProfile('wechat') 成功。
- validateProfile(wechat) valid。
- enterAsSend true 会 invalid。
- matchProfile 对 processName/title 匹配成功。
- resolveTargetByName 使用 mock observation 的 UIA 元素能解析 search_box/send_button。
- send_button risk 为 high。
- clickResolvedTarget high risk 未 confirmed 会拒绝。
- cache fallback 可解析。
- explicit xy fallback 可解析。
- qq profile valid。

测试不能依赖真实微信窗口。

## 验证命令

必须运行：

```bash
node tests/profile.test.cjs
node tests/window.test.cjs
node tests/smoke.cjs
node src/cli.cjs profiles
node src/cli.cjs resolve-target wechat send_button --json
node src/adapters/codex-mcp.cjs --self-test
```

## 完成汇报格式

```text
- 修改/新增文件
- 新增能力
- 验证结果
- 已知限制
- 下一步建议 Task C / Task D
```

## 特别提醒

这次不是做 demo 鼠标遥控器。目标是把“语义目标解析层”补上，让后续准备微信/QQ消息时不靠 Enter、不靠裸坐标、不靠 Agent 自觉。
