/**
 * core.cjs — Windows Computer Use Core 统一入口 (V2 Enhanced)
 * 导出全部核心能力供 CLI / MCP / OpenClaw 等 adapter 使用
 */
const screenshot = require('./modules/screenshot.cjs');
const input = require('./modules/input.cjs');
const window = require('./modules/window.cjs');
const uia = require('./modules/uia.cjs');
const cache = require('./modules/cache.cjs');
const safety = require('./modules/safety.cjs');
const gridvision = require('./modules/gridvision.cjs');
const profile = require('./modules/profile.cjs');
const resolver = require('./modules/resolver.cjs');

/**
 * 观察 — 截图 + 前景窗口 UIA 信息 + 窗口枚举
 */
function observe() {
  const cap = screenshot.capture('observe');
  let ui = null;
  try {
    ui = uia.dumpActiveWindowElements();
  } catch (e) {
    ui = { ok: false, error: e.message, elements: [], hwnd: 0, processName: 'Unknown', title: 'Unknown', diagnostics: {} };
  }
  let foregroundWindow = null;
  try {
    foregroundWindow = window.getForegroundWindow();
  } catch (e) {
    foregroundWindow = { ok: false, error: e.message };
  }
  let windows = [];
  try {
    windows = window.listWindows();
  } catch (e) {
    windows = [];
  }
  // Run profile matching
  let profileMatch = null;
  try {
    profileMatch = profile.matchProfile({ uia: ui, foregroundWindow });
  } catch (e) {
    profileMatch = { matched: false, appId: null, profile: null, score: 0, reasons: [] };
  }

  return {
    screenshot: cap,
    uia: ui,
    foregroundWindow,
    windowsCount: windows.length,
    timestamp: cap.timestamp,
    profileMatch
  };
}

/**
 * 截图
 */
function capture(label) {
  return screenshot.capture(label || 'screen');
}

/**
 * 枚举窗口
 */
function listWindows() {
  return window.listWindows();
}

/**
 * 获取前景窗口
 */
function getForegroundWindow() {
  return window.getForegroundWindow();
}

/**
 * 聚焦窗口
 */
function focusWindow(nameOrPid) {
  return window.focusWindow(nameOrPid);
}

/**
 * 粘贴文本
 */
function pasteText(text) {
  return input.pasteText(text);
}

/**
 * 按键
 */
function pressKey(key) {
  return input.pressKey(key);
}

/**
 * 点击坐标
 */
function clickXY(x, y) {
  return input.clickXY(x, y);
}

/**
 * 缓存坐标点
 */
function cachePoint(name, x, y, meta) {
  return cache.cachePoint(name, x, y, meta);
}

/**
 * 读取缓存点
 */
function getPoint(name) {
  return cache.getPoint(name);
}

/**
 * 点击缓存坐标
 */
function clickCachedPoint(name) {
  const p = cache.clickCachedPoint(name);
  return input.clickXY(p.x, p.y);
}

/**
 * 风险分类
 */
function classifyRisk(actionOrPlan) {
  if (Array.isArray(actionOrPlan)) {
    return safety.classifyPlanRisk(actionOrPlan);
  }
  return safety.classifyActionRisk(actionOrPlan);
}

/**
 * 发送前确认
 */
function verifyBeforeSend(ctx) {
  return safety.verifyBeforeSend(ctx);
}

/**
 * UIA 元素解析
 */
function dumpUia() {
  return uia.dumpActiveWindowElements();
}

/**
 * UIA 查找元素
 */
function findElementByName(name, opts) {
  return uia.findElementByName(name, opts);
}

/**
 * UIA 查找并 Invoke 元素
 */
function invokeElementByName(name, opts) {
  return uia.invokeElementByName(name, opts);
}

/**
 * 执行动作计划 — 核心编排函数
 * 支持 action 类型: observe, capture, focus_window, click_xy, paste_text, press_key, wait, cache_point, click_cached, verify_before_send, dump_uia, list_windows
 * 遇到 high_risk 且未确认则停止
 * @param {Array} actions
 * @param {{ dryRun?: boolean, confirmed?: boolean }} [opts]
 * @returns {Array<{ action: object, result: any }>}
 */
function runPlan(actions, opts) {
  const options = opts || {};
  const results = [];

  for (let i = 0; i < actions.length; i++) {
    const a = actions[i];

    // Safety check: classify action risk
    const risk = safety.classifyActionRisk(a);
    if (risk.level === 'high' && !options.confirmed) {
      throw new Error(`PLAN STOPPED — High risk action at index ${i} (${a.type}) not confirmed. Use options.confirmed=true or call verifyBeforeSend first.\nRisk reason: ${risk.reason}`);
    }

    const action = { ...a };

    if (options.dryRun) {
      results.push({ action, result: `[DRY RUN] would execute: ${a.type}` });
      continue;
    }

    let result;
    try {
      switch (a.type) {
        case 'observe':
          result = observe();
          break;
        case 'capture':
          result = screenshot.capture(a.label || 'plan_step');
          break;
        case 'focus_window':
          result = window.focusWindow(a.name || a.window);
          break;
        case 'click_xy':
          result = input.clickXY(a.x, a.y);
          break;
        case 'paste_text':
          result = input.pasteText(a.text || '');
          break;
        case 'press_key':
          result = input.pressKey(a.key || a.keys);
          break;
        case 'wait':
          const ms = a.ms || a.duration || 500;
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.min(ms, 100));
          const remaining = ms - Math.min(ms, 100);
          if (remaining > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, remaining);
          result = `waited ${ms}ms`;
          break;
        case 'cache_point':
          result = cache.cachePoint(a.name, a.x, a.y, a.meta);
          break;
        case 'click_cached':
          const cp = cache.clickCachedPoint(a.name);
          result = input.clickXY(cp.x, cp.y);
          break;
        case 'verify_before_send':
          result = safety.verifyBeforeSend({ ...(a.ctx || a.context || {}), confirmed: options.confirmed || a.confirmed });
          break;
        case 'dump_uia':
          result = uia.dumpActiveWindowElements();
          break;
        case 'list_windows':
          result = window.listWindows();
          break;
        default:
          result = `UNSUPPORTED ACTION: ${a.type}`;
      }
    } catch (e) {
      result = { error: e.message };
    }

    results.push({ action, result });

    // After verify_before_send fails, stop plan
    if (a.type === 'verify_before_send' && result && result.ok === false) {
      throw new Error(`PLAN STOPPED — verify_before_send failed at index ${i}: ${result.reason}`);
    }
  }

  return results;
}

module.exports = {
  observe,
  capture,
  listWindows,
  getForegroundWindow,
  focusWindow,
  pasteText,
  pressKey,
  clickXY,
  cachePoint,
  getPoint,
  clickCachedPoint,
  classifyRisk,
  verifyBeforeSend,
  dumpUia,
  findElementByName,
  invokeElementByName,
  runPlan,
  // Profile + Resolver exports
  listProfiles: profile.listProfiles,
  loadProfile: profile.loadProfile,
  matchProfile: profile.matchProfile,
  validateProfile: profile.validateProfile,
  getTargetSpec: profile.getTargetSpec,
  resolveTarget: resolver.resolveTarget,
  resolveTargetByName: resolver.resolveTargetByName,
  clickResolvedTarget: resolver.clickResolvedTarget,
  // sub-module access
  screenshot,
  input,
  window,
  uia,
  cache,
  safety,
  gridvision,
  profile,
  resolver
};