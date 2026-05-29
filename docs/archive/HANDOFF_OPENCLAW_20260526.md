# Windows Control Runner 交接卡 — 不能再偏轨道

> 时间：2026-05-26 00:32 GMT+8  
> 结论：停止“高深通用电脑操作系统”路线，回到最简单、最快能闭环的 Windows 控制路线。  
> 核心目标：在 OpenAI Windows computer-use 成熟前，先做出我们自己的可用闭环，别再无休止孵化。

---

## 1. 当前判断

用户打开 Codex 后确认：它所谓电脑操控，本质也就是两类：

```text
1. 浏览器 Browser
2. App / 本地程序
```

所以我们不需要再把事情设计成复杂的“通用操作系统”。

正确方向：

```text
Windows Control Runner
├─ Edge Browser Runner
└─ App Runner
```

先闭环，再抽象；先跑通，再优化；先实战，再沉淀 recipe。

---

## 2. 铁律：不能再偏

后续任何电脑操控任务必须遵守：

```text
1. 不再继续 Task A/B/C/D 式无休止架构孵化。
2. 不再优先设计 Codex/OpenClaw/Agent 接入层。
3. 不再把坐标缓存当第一执行路径。
4. 不再用 Chrome 代替浏览器主线；浏览器主线固定 Edge。
5. 不再用旧绝对坐标启动/点击程序。
6. 不再把一次简单输入成功包装成系统成功。
7. 每次只做一个真实任务闭环，失败就找原因，只补一个点。
```

一句话：

```text
先喝汤，再谈满汉全席。
```

---

## 3. 最小产品形态

项目不要再叫“大而全 Computer Use Core”。

当前产品名：

```text
Windows Control Runner
```

最小目录建议：

```text
windows-control-runner/
├─ src/
│  ├─ edge_runner.cjs        # 浏览器任务主线
│  ├─ app_runner.cjs         # 本地程序任务主线
│  ├─ screenshot.cjs         # 截图
│  ├─ input.cjs              # 粘贴、快捷键、鼠标
│  ├─ uia.cjs                # UIA / Accessibility
│  ├─ gridmark.cjs           # 截图打标 / 视觉兜底
│  └─ recipe_runner.cjs      # 成功流程复用
├─ recipes/
│  ├─ edge_search.json
│  ├─ edge_form_submit.json
│  ├─ edge_upload_file.json
│  └─ app_wechat_prepare.json
├─ runs/
│  └─ 每次实战证据
└─ HANDOFF.md
```

如果继续沿用旧目录，也必须把主线写清楚，避免被旧设计带偏。

当前旧项目位置：

```text
C:\Users\Administrator\.openclaw\workspace\windows-computer-use-core
```

旧 GridVision 位置：

```text
C:\Users\Administrator\.openclaw\workspace\gridvision
```

---

## 4. 第一阶段：Edge 浏览器闭环

浏览器主线固定：

```text
Microsoft Edge
```

原因：之前已经定过，Edge UI 树稳定，适合网页自动化主线。

执行优先级：

```text
1. Edge / DOM / UIA / Accessibility Tree
2. 键盘快捷键
3. 截图验证
4. 局部截图 + 打标
5. 坐标兜底
```

### 4.1 Edge 搜索任务

目标：

```text
打开 Edge
进入搜索页
用 UI 树/地址栏输入关键词
提交搜索
截图验证结果页
保存 recipe
```

验收：

```text
runs/edge-search-*/
├─ before.png/json
├─ after.png/json
├─ recipe.json
└─ result.md
```

### 4.2 Edge 复杂表格填写提交

目标：

```text
打开指定测试表单页
定位多个输入框/下拉框/复选框
填写内容
提交
截图验证提交结果
```

要求：

```text
优先 UI 树/DOM；不要手写裸坐标。
```

### 4.3 Edge 上传文件

目标：

```text
打开上传页面
点击上传控件
处理文件选择框
选择本地文件
上传
截图验证
```

注意：文件选择框属于系统 App 场景，可走 app_runner。

### 4.4 滑块/验证类流程

原则：

```text
不绕过风控，不做破解。
```

可做：

```text
识别是否出现滑块/验证
截图提示用户人工处理
人工完成后继续流程
```

---

## 5. 第二阶段：App / 本地程序闭环

程序不是从任务栏坐标点开。

正确流程：

```text
1. 用命令/路径/协议/进程拉起 UI
2. focus-window / MainWindowHandle 聚焦
3. observe 截图确认目标窗口
4. 尝试 UIA 树
5. UIA 不可用 → 截图 + 局部打标
6. 成功操作后沉淀 recipe
7. 下次运行先验证窗口/截图状态，再复用
```

核心理由：

```text
用户中间开了多少软件不重要。
只要我们第一步能把目标 App UI 拉起来，后面截图界面基本稳定。
变化主要是联系人/列表位置，需要通过截图识别或打标解决。
```

### 5.1 微信路线

微信属于 App Runner，不是浏览器。

已实战证明：

```text
focus-window Weixin 可用
observe 可识别前景窗口 Weixin
profileMatch 能识别 wechat
UIA elements=0
点击输入框 + 粘贴中文可用
未发送状态截图可确认
```

当前成功证据：

```text
C:\Users\Administrator\.openclaw\workspace\windows-computer-use-core\runs\wechat-20260525-235546\parent-review.md
```

ready 截图：

```text
C:\Users\Administrator\.openclaw\workspace\windows-computer-use-core\captures\wechat_ready_to_send_20260525_235553.png
```

但要废弃：

```text
wechat.taskbar 旧绝对坐标启动方式
```

微信后续正确策略：

```text
focus Weixin
截图确认聊天页
如果需要找联系人：局部截图/打标/搜索框验证
输入框：截图定位或窗口相对位置
发送：默认不点；必须人工确认
```

---

## 6. 已有真实能力，不要浪费

当前实战确认可用：

```text
1. 截图 capture / observe 可用
2. 前景窗口识别 GetForegroundWindow 可用
3. focus-window fallback 可用：processMainWindowHandle
4. 中文剪贴板 + 硬件 Ctrl+V 可用
5. 记事本中文输入成功
6. 浏览器搜索成功，但用的是 Chrome，后续必须改 Edge
7. 微信聊天页只输入不发送成功
8. 微信 UIA 不可用，必须走截图/打标/相对窗口策略
```

失败教训：

```text
1. listWindows 仍返回 0，不能作为唯一窗口来源。
2. 旧绝对坐标缓存不可靠。
3. Chrome 测试不能代表 Edge 主线。
4. 大量 Profile/Resolver/Adapter 设计在当前阶段是干扰。
```

---

## 7. 后续开发节奏

每轮只允许：

```text
一个任务
一次实战
一份证据
一个问题
一个修复
```

禁止：

```text
一次写十个模块
一次设计未来全生态
一次把 Codex/OpenClaw/CLI/MCP 全接上
```

推荐节奏：

```text
Round 1：Edge 搜索闭环
Round 2：Edge 表格填写提交
Round 3：Edge 上传文件
Round 4：App 微信 prepare-only，截图打标版
Round 5：沉淀 recipe_runner
```

---

## 8. 视觉模型/API 风险

用户判断：大多数模型已支持图像识别，真正问题可能是：

```text
视觉模型 API 限流
首次操作很慢
```

应对：

```text
1. 首次操作允许慢，用视觉/打标建立 recipe。
2. 成功后沉淀 recipe，下次先验证页面指纹，再复用。
3. 视觉调用只在首次定位/异常/页面变动时使用。
4. 视觉限流时降级：截图给用户人工确认/打标。
```

---

## 9. 下一步唯一任务

不要再设计。

下一步只做：

```text
Edge 搜索闭环
```

要求：

```text
1. 必须打开 Edge，不用 Chrome。
2. 优先 UIA/Accessibility 找地址栏或页面输入框。
3. 输入关键词。
4. 提交搜索。
5. 截图验证结果页。
6. 保存 runs/edge-search-* 证据。
7. 沉淀第一个 recipe。
```

验收输出：

```text
我操控了什么
实际结果是什么
截图证据在哪里
失败点是什么
下一步只修什么
```

---

## 10. 一句话提醒未来执行者

```text
别再孵化。浏览器先用 Edge 打穿，程序先命令拉 UI，再 UI树，不行截图打标。坐标只能兜底，旧坐标不能直接点。
```
