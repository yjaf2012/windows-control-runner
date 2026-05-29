const fs = require('fs');
const path = require('path');
const { execFileSync, spawn } = require('child_process');
const core = require('./core.cjs');

const ROOT = path.join(__dirname, '..');
const RUNS_DIR = path.join(ROOT, 'runs');
const RECIPES_DIR = path.join(ROOT, 'recipes');

function stamp() {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function writeJson(file, data) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
}

function copyCapture(capture, dest) {
  if (capture && capture.path && fs.existsSync(capture.path)) {
    fs.copyFileSync(capture.path, dest);
  }
}

function findEdgePath() {
  const candidates = [
    process.env['ProgramFiles(x86)'] && path.join(process.env['ProgramFiles(x86)'], 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Microsoft', 'Edge', 'Application', 'msedge.exe')
  ].filter(Boolean);
  return candidates.find(p => fs.existsSync(p)) || 'msedge.exe';
}

function launchEdge() {
  const edge = findEdgePath();
  try {
    spawn(edge, ['about:blank'], { detached: true, stdio: 'ignore' }).unref();
    return { ok: true, method: 'spawn', edge };
  } catch (error) {
    execFileSync('powershell', [
      '-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command',
      'Start-Process msedge.exe about:blank'
    ], { stdio: 'ignore' });
    return { ok: true, method: 'powershell-start-process', edge: 'msedge.exe', fallbackError: error.message };
  }
}

function focusEdge(timeoutMs = 6000) {
  const started = Date.now();
  let lastError = null;
  while (Date.now() - started < timeoutMs) {
    try {
      return core.focusWindow('msedge');
    } catch (error) {
      lastError = error;
      sleep(350);
    }
  }
  throw lastError || new Error('Edge focus timed out');
}

function edgeSearch(keyword, opts = {}) {
  if (!keyword || !String(keyword).trim()) {
    throw new Error('Usage: edgeSearch <keyword>');
  }

  fs.mkdirSync(RUNS_DIR, { recursive: true });
  fs.mkdirSync(RECIPES_DIR, { recursive: true });

  const runId = `edge-search-${stamp()}`;
  const runDir = path.join(RUNS_DIR, runId);
  fs.mkdirSync(runDir, { recursive: true });

  const steps = [];
  const query = String(keyword).trim();
  const searchUrl = `https://www.bing.com/search?q=${encodeURIComponent(query)}`;

  const launch = launchEdge();
  steps.push({ action: 'launch_edge', result: launch });
  sleep(opts.launchWaitMs || 1200);

  const focus = focusEdge();
  steps.push({ action: 'focus_edge', result: focus });
  sleep(300);

  const before = core.observe();
  writeJson(path.join(runDir, 'before.json'), before);
  copyCapture(before.screenshot, path.join(runDir, 'before.png'));

  const addressHotkey = core.pressKey(['ctrl', 'l']);
  steps.push({ action: 'hotkey_address_bar', result: addressHotkey });
  sleep(180);

  const paste = core.pasteText(searchUrl);
  steps.push({ action: 'paste_search_url', result: paste, value: searchUrl });
  sleep(180);

  const enter = core.pressKey('enter');
  steps.push({ action: 'submit_search', result: enter });
  sleep(opts.resultWaitMs || 2500);

  const after = core.observe();
  writeJson(path.join(runDir, 'after.json'), after);
  copyCapture(after.screenshot, path.join(runDir, 'after.png'));

  const recipe = {
    id: 'edge_search',
    version: 1,
    app: 'Microsoft Edge',
    task: 'Search the web from Edge address bar',
    strategy: 'launch Edge, focus msedge window, Ctrl+L, paste Bing search URL, Enter, screenshot verify',
    inputs: { keyword: query, searchUrl },
    actions: [
      { type: 'launch_app', app: 'msedge', args: ['about:blank'] },
      { type: 'focus_window', name: 'msedge' },
      { type: 'observe', saveAs: 'before' },
      { type: 'press_key', key: 'ctrl+l' },
      { type: 'paste_text', text: searchUrl },
      { type: 'press_key', key: 'enter' },
      { type: 'observe', saveAs: 'after' }
    ],
    verification: {
      method: 'screenshot_and_foreground_window',
      expectedProcess: 'msedge',
      expectedUrlContains: 'bing.com/search'
    }
  };
  writeJson(path.join(runDir, 'recipe.json'), recipe);
  writeJson(path.join(RECIPES_DIR, 'edge_search.json'), recipe);

  const result = {
    runId,
    runDir,
    keyword: query,
    searchUrl,
    beforeScreenshot: path.join(runDir, 'before.png'),
    afterScreenshot: path.join(runDir, 'after.png'),
    foregroundAfter: after.foregroundWindow,
    profileAfter: after.profileMatch,
    steps
  };

  const md = [
    `# Edge Search Run ${runId}`,
    '',
    `Keyword: ${query}`,
    '',
    '## What Was Controlled',
    '',
    'Microsoft Edge was launched/focused, the address bar was selected with Ctrl+L, a Bing search URL was pasted, and Enter submitted the search.',
    '',
    '## Evidence',
    '',
    `Before screenshot: ${result.beforeScreenshot}`,
    '',
    `After screenshot: ${result.afterScreenshot}`,
    '',
    '## Result',
    '',
    `Foreground process after run: ${after.foregroundWindow && after.foregroundWindow.processName}`,
    '',
    `Foreground title after run: ${after.foregroundWindow && after.foregroundWindow.title}`,
    '',
    '## Known Weak Point',
    '',
    'This first loop uses keyboard control and screenshot verification. It does not yet read the browser DOM or address bar URL through an accessibility API.',
    '',
    '## Next Fix Only',
    '',
    'Add stronger Edge result verification through UIA/Accessibility or DevTools Protocol before moving to forms/upload tasks.',
    ''
  ].join('\n');
  fs.writeFileSync(path.join(runDir, 'result.md'), md, 'utf8');

  return result;
}

if (require.main === module) {
  const keyword = process.argv.slice(2).join(' ');
  const result = edgeSearch(keyword || 'Windows Control Runner smoke test');
  console.log(JSON.stringify(result, null, 2));
}

module.exports = { edgeSearch };
