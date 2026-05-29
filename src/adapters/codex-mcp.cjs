#!/usr/bin/env node
/**
 * codex-mcp.cjs — MCP stdio server for Windows Control Runner
 *
 * Exposes Edge CDP browser capabilities as callable MCP tools.
 * Spawned by Codex via .mcp.json config.
 *
 * Usage:
 *   node src/adapters/codex-mcp.cjs          # Start MCP server (stdio)
 *   node src/adapters/codex-mcp.cjs --help   # Help
 */

const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const RUNS_DIR = path.join(ROOT, 'runs');

// Lazy imports — loaded on first tool call so --help is instant
let cdp, smart, core;

function ensureImports() {
  if (!cdp) cdp = require('../edge_cdp.cjs');
  if (!smart) smart = require('../smart_browser.cjs');
  if (!core) core = require('../core.cjs');
}

// ─── State ───────────────────────────────────────────────────────────
let _state = null; // { port, tabId, launch }

async function ensurePage(url) {
  ensureImports();
  if (!_state) {
    const launch = await cdp.ensureEdgeCdp({ launchTimeoutMs: 15000 });
    const port = launch.port;
    // Wait for CDP to be ready
    await cdp.waitForCdp(port, 10000);
    // Find existing page or create one
    const targets = await cdp.listTargets(port);
    let tabId = null;
    const page = targets.find(t => t.type === 'page' && t.url && t.url !== 'about:blank');
    if (page) tabId = page.id;
    if (!tabId) {
      const newPage = await cdp.newPage(port);
      tabId = newPage.id;
    }
    _state = { port, tabId, launch };
  }
  if (url && url !== 'about:blank') {
    await cdp.navigate(_state.port, _state.tabId, url);
    await cdp.sleep(1500);
  }
  return _state;
}

async function ensureRunDir(label) {
  const ts = new Date().toISOString().replace(/[:-]/g, '').replace(/\..+/, '').replace('T', '-');
  const dir = path.join(RUNS_DIR, `${label}-${ts}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

// ─── Tool Implementations ─────────────────────────────────────────────

async function toolNavigate(args) {
  const { url } = args;
  if (!url) throw new Error('url is required');
  const state = await ensurePage();
  await cdp.navigate(state.port, state.tabId, url);
  await cdp.sleep(1500);
  return { ok: true, url };
}

async function toolObserve(args) {
  const state = await ensurePage(args && args.url);
  const runDir = await ensureRunDir('mcp-observe');
  // Screenshot
  const screenshot = await cdp.capturePage(state.port, state.tabId);
  const imgPath = path.join(runDir, 'target.png');
  fs.writeFileSync(imgPath, Buffer.from(screenshot.data, 'base64'));
  // DOM state
  const dom = await cdp.evalJs(state.port, state.tabId, `({
    url: location.href,
    title: document.title,
    text: (document.body ? document.body.innerText : "").slice(0, 20000)
  })`);
  // Visible interactive elements via DOM
  const elements = await cdp.evalJs(state.port, state.tabId, `(() => {
    const es = [];
    const tags = ['a','button','input','select','textarea','[tabindex]','[role="button"]','[role="link"]','[role="textbox"]'];
    document.querySelectorAll(tags.join(',')).forEach(el => {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && r.top >= 0 && r.left >= 0) {
        es.push({
          tag: el.tagName.toLowerCase(),
          text: (el.textContent || el.value || el.placeholder || '').trim().slice(0, 100),
          rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
          type: el.type || '',
          id: el.id || '',
          href: (el.href || '').slice(0, 200)
        });
      }
    });
    return es;
  })()`);
  return {
    ok: true,
    url: dom.url,
    title: dom.title,
    textPreview: (dom.text || '').slice(0, 5000),
    elements: elements.slice(0, 80),
    screenshot: imgPath
  };
}

async function toolClick(args) {
  const state = await ensurePage();
  const { selector, text } = args;
  if (selector) {
    // Wait for selector then click via CDP
    const found = await cdp.waitForSelector(state.port, state.tabId, selector, 5000);
    if (!found) throw new Error(`Selector not found: ${selector}`);
    await cdp.focusElement(state.port, state.tabId, selector);
    await cdp.sleep(200);
    // For click, use CDP Runtime to dispatch click
    await cdp.fireJs(state.port, state.tabId, `document.querySelector('${selector.replace(/'/g, "\\'")}').click()`);
  } else if (text) {
    // Try to match by text content via CDP
    const escaped = text.replace(/'/g, "\\'");
    const result = await cdp.evalJs(state.port, state.tabId, `(() => {
      const candidates = [];
      document.querySelectorAll('a,button,input[type="submit"],input[type="button"],[role="button"],[role="link"]').forEach(el => {
        const t = (el.textContent || el.value || '').trim();
        if (t.includes('${escaped}')) candidates.push(el);
      });
      if (candidates.length > 0) {
        candidates[0].scrollIntoView({block:'center'});
        candidates[0].click();
        return { ok: true, matched: (candidates[0].textContent || candidates[0].value || '').trim().slice(0, 100) };
      }
      return { ok: false };
    })()`);
    if (!result.ok) throw new Error(`No element found with text: ${text}`);
  } else {
    throw new Error('Either selector or text is required');
  }
  await cdp.sleep(500);
  return { ok: true };
}

async function toolType(args) {
  const { text } = args;
  if (!text) throw new Error('text is required');
  ensureImports();
  // Use core paste (clipboard + Ctrl+V)
  const result = core.pasteText(text);
  return { ok: result.ok, method: 'clipboard+ctrl+v' };
}

async function toolSearch(args) {
  const { keyword } = args;
  if (!keyword) throw new Error('keyword is required');
  const state = await ensurePage('https://www.baidu.com');
  await cdp.sleep(1000);
  // Find search input and type
  const inputFound = await cdp.waitForSelector(state.port, state.tabId, 'input[name="wd"],input#kw,input[type="text"]', 5000);
  if (!inputFound) throw new Error('Search input not found');
  await cdp.focusElement(state.port, state.tabId, 'input[name="wd"],input#kw,input[type="text"]');
  // Use Ctrl+A then clipboard paste
  ensureImports();
  core.pasteText(keyword);
  await cdp.sleep(300);
  // Submit
  await cdp.fireJs(state.port, state.tabId, `document.querySelector('input[type="submit"],input[name="submit"],button[type="submit"]')?.click()`);
  await cdp.sleep(2000);
  return { ok: true };
}

async function toolScreenshot(args) {
  const state = await ensurePage();
  const screenshot = await cdp.capturePage(state.port, state.tabId);
  const runDir = await ensureRunDir('mcp-screenshot');
  const imgPath = path.join(runDir, 'target.png');
  fs.writeFileSync(imgPath, Buffer.from(screenshot.data, 'base64'));
  return { ok: true, path: imgPath };
}

async function toolExecute(args) {
  const { code } = args;
  if (!code) throw new Error('code is required');
  const state = await ensurePage();
  const result = await cdp.evalJs(state.port, state.tabId, code);
  return { ok: true, result };
}

async function toolTabList(args) {
  ensureImports();
  const launch = await cdp.ensureEdgeCdp({ launchTimeoutMs: 10000 });
  const targets = await cdp.listTargets(launch.port);
  const pages = targets.filter(t => t.type === 'page').map((t, i) => ({
    index: i,
    id: t.id,
    url: (t.url || '').slice(0, 200),
    title: t.title || ''
  }));
  return { ok: true, tabs: pages };
}

async function toolTabNew(args) {
  const { url } = args;
  if (!url) throw new Error('url is required');
  const launch = await cdp.ensureEdgeCdp({ launchTimeoutMs: 10000 });
  const tab = await cdp.newTab(launch.port, url);
  _state = { port: launch.port, tabId: tab.id, launch };
  return { ok: true, tabId: tab.id };
}

async function toolTabSwitch(args) {
  const { index } = args;
  if (index === undefined) throw new Error('index is required');
  const launch = await cdp.ensureEdgeCdp({ launchTimeoutMs: 10000 });
  const targets = await cdp.listTargets(launch.port);
  const pages = targets.filter(t => t.type === 'page');
  const target = pages[index];
  if (!target) throw new Error(`Tab index ${index} not found (have ${pages.length} tabs)`);
  await cdp.switchTab(launch.port, target.id);
  _state = { port: launch.port, tabId: target.id, launch };
  return { ok: true, url: (target.url || '').slice(0, 200) };
}

async function toolTabClose(args) {
  const { tabId } = args;
  const launch = await cdp.ensureEdgeCdp({ launchTimeoutMs: 10000 });
  if (tabId) {
    await cdp.closeTab(launch.port, tabId);
  } else {
    // Close current tab
    if (_state && _state.tabId) {
      await cdp.closeTab(launch.port, _state.tabId);
      _state = null;
    }
  }
  return { ok: true };
}

// ─── Tool Registry ────────────────────────────────────────────────────

const TOOLS = [
  {
    name: 'browser_navigate',
    description: 'Navigate Edge to a URL. Returns when page loads.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Full URL to navigate to (e.g. https://www.baidu.com)' }
      },
      required: ['url']
    }
  },
  {
    name: 'browser_observe',
    description: 'Take screenshot and read current page state (URL, title, text content, interactive elements). Use this first to understand what is on screen.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Optional: navigate to URL before observing' }
      }
    }
  },
  {
    name: 'browser_click',
    description: 'Click an element on the page by CSS selector or visible text content.',
    inputSchema: {
      type: 'object',
      properties: {
        selector: { type: 'string', description: 'CSS selector (e.g. #search-btn, .submit, button)' },
        text: { type: 'string', description: 'Visible text of element to click (e.g. "登录", "搜索")' }
      }
    }
  },
  {
    name: 'browser_type',
    description: 'Type text into the currently focused element using hardware Ctrl+V paste. Reliable with React/canvas editors.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Text to input' }
      },
      required: ['text']
    }
  },
  {
    name: 'browser_search',
    description: 'Open Baidu and search for a keyword.',
    inputSchema: {
      type: 'object',
      properties: {
        keyword: { type: 'string', description: 'Search keyword' }
      },
      required: ['keyword']
    }
  },
  {
    name: 'browser_screenshot',
    description: 'Take a screenshot of the current browser page.',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'browser_execute',
    description: 'Execute arbitrary JavaScript in the browser page and get the result.',
    inputSchema: {
      type: 'object',
      properties: {
        code: { type: 'string', description: 'JavaScript code to execute. Return value is serialized.' }
      },
      required: ['code']
    }
  },
  {
    name: 'browser_tab_list',
    description: 'List all open Edge tabs.',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'browser_tab_new',
    description: 'Open a new Edge tab.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'URL to open in new tab' }
      },
      required: ['url']
    }
  },
  {
    name: 'browser_tab_switch',
    description: 'Switch to a tab by index (0-based).',
    inputSchema: {
      type: 'object',
      properties: {
        index: { type: 'number', description: 'Tab index (0 = first tab)' }
      },
      required: ['index']
    }
  },
  {
    name: 'browser_tab_close',
    description: 'Close the current or specified tab.',
    inputSchema: {
      type: 'object',
      properties: {
        tabId: { type: 'string', description: 'Optional: tab ID to close. Defaults to current tab.' }
      }
    }
  }
];

const HANDLERS = {
  browser_navigate: toolNavigate,
  browser_observe: toolObserve,
  browser_click: toolClick,
  browser_type: toolType,
  browser_search: toolSearch,
  browser_screenshot: toolScreenshot,
  browser_execute: toolExecute,
  browser_tab_list: toolTabList,
  browser_tab_new: toolTabNew,
  browser_tab_switch: toolTabSwitch,
  browser_tab_close: toolTabClose
};

// ─── MCP Protocol ─────────────────────────────────────────────────────

function jsonRpcError(id, code, message, data) {
  return JSON.stringify({ jsonrpc: '2.0', id, error: { code, message, data } });
}
function jsonRpcResult(id, result) {
  return JSON.stringify({ jsonrpc: '2.0', id, result });
}

async function handleRequest(line) {
  let req;
  try {
    req = JSON.parse(line);
  } catch {
    console.error(JSON.stringify({ jsonrpc: '2.0', error: { code: -32700, message: 'Parse error' } }));
    return;
  }

  const id = req.id;
  const method = req.method;

  try {
    switch (method) {
      // MCP initialization
      case 'initialize':
        console.log(jsonRpcResult(id, {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'windows-control-runner', version: '1.0.0' }
        }));
        break;

      case 'notifications/initialized':
        // No response needed
        break;

      // Tool listing
      case 'tools/list':
        console.log(jsonRpcResult(id, { tools: TOOLS }));
        break;

      // Tool execution
      case 'tools/call': {
        const { name, arguments: args } = req.params || {};
        if (!name) { console.log(jsonRpcError(id, -32602, 'Missing tool name')); break; }
        const handler = HANDLERS[name];
        if (!handler) { console.log(jsonRpcError(id, -32601, `Unknown tool: ${name}`)); break; }
        const result = await handler(args || {});
        console.log(jsonRpcResult(id, { content: [{ type: 'text', text: JSON.stringify(result) }] }));
        break;
      }

      // Legacy support
      case 'ping':
        console.log(jsonRpcResult(id, { status: 'ok' }));
        break;

      default:
        if (id != null) console.log(jsonRpcError(id, -32601, `Method not found: ${method}`));
    }
  } catch (e) {
    console.log(jsonRpcError(id, -32603, e.message));
  }
}

// ─── Main ─────────────────────────────────────────────────────────────

if (process.argv.includes('--help') || process.argv.includes('-h')) {
  console.log(`Windows Control Runner MCP Server
Exposes browser automation tools to Codex.

Usage:
  node src/adapters/codex-mcp.cjs    Start MCP server (stdio)
`);
  process.exit(0);
}

// ─── Main Loop ─────────────────────────────────────────────────────────────

let _pendingOps = 0;

const readline = require("readline");
const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  if (line.trim()) {
    _pendingOps++;
    handleRequest(line.trim()).finally(() => {
      _pendingOps--;
      if (_pendingOps === 0 && rl.closed) maybeExit();
    });
  }
});
process.stdin.on("end", () => {
  if (_pendingOps === 0) maybeExit();
});

function maybeExit() {
  // Give a short grace period for any remaining ops
  setTimeout(() => process.exit(0), 200);
}
