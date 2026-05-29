# Task B Parent Review — Profile + Resolver

时间：2026-05-25

## 结论

Task B 已通过父级复核。新增 Profile + Resolver 层，Core 现在可以根据应用 profile 解析语义目标，不再只能裸坐标/裸按键。

关键安全约束保留：

- `wechat.send_button` / `qq.send_button` 均为 `high` risk。
- `inputPolicy.enterAsSend` 必须为 `false`；如果设为 `true`，`validateProfile()` 会判 invalid。
- `clickResolvedTarget()` 对 high risk 目标在未 `confirmed=true` 时拒绝点击。
- CLI 的 `resolve-target` 默认只解析，不点击。

## 父级复核过的文件

- `src/modules/profile.cjs`
- `src/modules/resolver.cjs`
- `src/core.cjs`
- `src/cli.cjs`
- `profiles/wechat.json`
- `profiles/qq.json`
- `tests/profile.test.cjs`

## 新增能力

### Profile

- `listProfiles()`
- `loadProfile(appId)`
- `matchProfile(observationOrWindow)`
- `validateProfile(profile)`
- `getTargetSpec(appId, targetName)`

### Resolver

解析优先级：

```text
UIA element
→ profile cache point
→ explicit xy
→ unresolved
```

导出：

- `resolveTarget(targetSpec, observation, opts)`
- `resolveTargetByName(appId, targetName, observation, opts)`
- `clickResolvedTarget(resolved, opts)`

### Core / CLI

Core 新增导出 profile/resolver 相关函数，并且 `observe()` 保留旧字段，同时增加 `profileMatch`。

CLI 新增：

```bash
node src/cli.cjs profiles
node src/cli.cjs profile-match
node src/cli.cjs resolve-target wechat send_button --json
```

## 父级验证结果

```text
node tests\profile.test.cjs
→ === ALL PROFILE TESTS PASSED ===

node tests\window.test.cjs
→ === ALL WINDOW TESTS PASSED ===

node tests\smoke.cjs
→ === ALL SMOKE TESTS PASSED ===

node src\cli.cjs profiles
→ Available profiles (2): qq, wechat

node src\cli.cjs resolve-target wechat send_button --json
→ resolved=true, method=xy, risk=high, point=(1800,850), confidence=0.3

node src\adapters\codex-mcp.cjs --self-test
→ === Self test PASSED ===
```

## 运行态观察

当前前景窗口：

```text
getForegroundWindow: hwnd=132698, title="OpenClaw Control - Google Chrome", process=chrome
```

UIA：

```text
dumpUIA: ok=true, processName=chrome, elements=0
```

`listWindows()` 当前环境仍返回 0，这个是已知限制，不阻塞 Task B，因为 `getForegroundWindow()` 可用。

## 已知限制

1. `classNames` 匹配只是预留，尚未接 user32 类名检测。
2. 微信/QQ profile 的 `xy` 是默认兜底点，后续需要校准/缓存机制，不能直接当最终坐标。
3. OCR/GridVision 还未接入 Resolver，只预留了层级。
4. Codex MCP Adapter 暂未暴露 `resolve_target` / `prepare_message`，目前仍是 `observe/run_plan/verify_before_send` 三个工具。
5. 当前 Task B 不做真实微信/QQ实操，不发送消息。

## 下一步建议

继续 Task C：Verifier + Evidence。

目标：

- 新增 `evidence.cjs`。
- 新增 `verifier.cjs`。
- 增强 `verifyBeforeSend()`。
- 检查截图新鲜度、activeWindow/contact/messagePreview、目标 profile、ready_to_send 证据包。
- 为 Task D `prepareMessage()` 打基础。
