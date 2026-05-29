# Windows Control Runner

Windows 计算机控制工具，核心能力是通过 **Microsoft Edge CDP** 进行浏览器自动化，辅以 Windows UI 自动化（截图、点击、粘贴、窗口管理）。

> 比 Codex 内置浏览器工具更灵活、更可控、可编程。

## 目录结构

```
src/                 # 核心源码
  cli.cjs            # CLI 入口
  edge_cdp.cjs       # Edge CDP 客户端 (29 个导出函数)
  smart_browser.cjs  # 智能浏览器控制器 (observe -> act -> verify)
  browser_recipe_runner.cjs  # Recipe 执行引擎 (20+ 动作类型)
  browser_safety.cjs # 安全审核层
  browser_runner.cjs # 浏览器测试运行器
  edge_runner.cjs    # Edge 键盘/UIA 搜索
  core.cjs           # Windows 核心自动化 (截图/点击/粘贴/窗口)
  modules/           # 模块 (screenshot, input, window, uia, cache, safety, etc.)
  adapters/          # 适配器 (codex-mcp)
recipes/             # Recipe JSON 文件 (可回放的浏览器流程)
runs/                # 每次运行的证据 (截图 + JSON + 结果)
captures/            # 截图存储
downloads/           # 浏览器下载文件
docs/                # 设计文档
docs/archive/        # 旧版归档文档 (前身 "general computer use core")
.edge-cdp-profile/   # Edge 持久化浏览器配置 (勿删)
```

## 当前方向

项目优先深挖为 **浏览器 RPA 自动化服务**：先用 `browser-agent` 跑通真实重复网页任务，再沉淀为可回放 Recipe，用于批量上传、数据采集、重复录入和后台监控等可收费场景。

详见 [docs/RPA_MONETIZATION_PLAN.md](docs/RPA_MONETIZATION_PLAN.md)。

## 快速开始

### 首次登录 (一次性)
```
node src/cli.cjs browser-open-login <url>
```
Edge 打开带持久化配置文件的窗口，手动登录一次后 Cookie 永久保留。

### 运行浏览器任务
```
# 智能浏览器控制 (推荐用于新任务)
node src/cli.cjs browser-agent "搜索新款跑鞋" [https://s.1688.com]
node src/cli.cjs browser-smart "打开首页截图" [url]
node src/cli.cjs browser-observe [url]

# Recipe 回放 (流程确认后)
node src/cli.cjs browser-recipe <recipe.json> [inputs.json]

# 基础操作
node src/cli.cjs browser-search <keyword>
node src/cli.cjs tab-list
node src/cli.cjs tab-new <url>
node src/cli.cjs tab-close [tabId]
node src/cli.cjs tab-switch <index>
```

### Windows UI 操作
```
node src/cli.cjs observe
node src/cli.cjs click <x> <y>
node src/cli.cjs paste <text>
node src/cli.cjs press-key <key>
node src/cli.cjs focus-window <name>
```

## 已有 Recipe

| Recipe | 路径 | 已验证 |
|--------|------|--------|
| Edge 搜索 | recipes/edge_search.json | OK |
| Edge CDP 搜索 | recipes/edge_search_cdp.json | OK |
| 表单填写提交 | recipes/edge_form_submit.json | OK |
| 文件上传 | recipes/edge_upload_file.json | OK |
| 文件下载 | recipes/edge_download_file.json | OK |
| JS 对话框处理 | recipes/edge_dialog_flow.json | OK |
| 权限检测 | recipes/edge_permission_detect.json | OK |
| 豆包去白底 | recipes/doubao-white-bg.json | OK |

## 关键设计

- **浏览器**: Microsoft Edge (CDP)，持久化配置文件
- **文本输入**: 剪贴板 + 硬件 Ctrl+V (兼容 React/Canvas)
- **新任务入口**: 智能控制器 (observe -> act -> verify)
- **Recipe**: 流程跑通后沉淀为可回放 JSON
- **安全**: 阻止付款/删除/发送/发布等高风险操作
- **验证码**: 检测后标记人工交接，不绕过

## 测试

```
node tests/smoke.cjs
node src/cli.cjs browser-suite
```

## 旧版归档

旧版 "General Computer Use Core" 的设计文档、身份文件等已归档至 `docs/archive/`，仅供参考。
