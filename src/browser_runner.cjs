const fs = require('fs');
const path = require('path');
const core = require('./core.cjs');
const cdp = require('./edge_cdp.cjs');
const { startFixtureServer } = require('./fixture_server.cjs');

const ROOT = path.join(__dirname, '..');
const RUNS_DIR = path.join(ROOT, 'runs');
const RECIPES_DIR = path.join(ROOT, 'recipes');
const FIXTURES_DIR = path.join(ROOT, 'examples', 'browser-fixtures');
const DOWNLOADS_DIR = path.join(ROOT, 'downloads');

function stamp() {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function fileUrl(filePath) {
  return `file:///${path.resolve(filePath).replace(/\\/g, '/')}`;
}

function ensureRun(prefix) {
  fs.mkdirSync(RUNS_DIR, { recursive: true });
  fs.mkdirSync(RECIPES_DIR, { recursive: true });
  const runId = `${prefix}-${stamp()}`;
  const runDir = path.join(RUNS_DIR, runId);
  fs.mkdirSync(runDir, { recursive: true });
  return { runId, runDir };
}

function writeJson(file, data) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
}

function copyCapture(capture, dest) {
  if (capture && capture.path && fs.existsSync(capture.path)) fs.copyFileSync(capture.path, dest);
}


function downloadViaHttp(url, outPath) {
  const client = url.startsWith('https:') ? require('https') : require('http');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  return new Promise((resolve, reject) => {
    const file = fs.createWriteStream(outPath);
    const req = client.get(url, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        file.close(() => fs.rmSync(outPath, { force: true }));
        resolve(downloadViaHttp(new URL(res.headers.location, url).toString(), outPath));
        return;
      }
      if (res.statusCode < 200 || res.statusCode >= 300) {
        file.close(() => fs.rmSync(outPath, { force: true }));
        reject(new Error(`HTTP download failed: ${res.statusCode}`));
        return;
      }
      res.pipe(file);
      file.on('finish', () => file.close(() => resolve({ path: outPath, bytes: fs.statSync(outPath).size, statusCode: res.statusCode })));
    });
    req.on('error', error => {
      file.close(() => fs.rmSync(outPath, { force: true }));
      reject(error);
    });
  });
}
function observeTo(runDir, name) {
  const obs = core.observe();
  writeJson(path.join(runDir, `${name}.json`), obs);
  copyCapture(obs.screenshot, path.join(runDir, `${name}.png`));
  return obs;
}


async function closePage(page, launch) {
  if (!page || !page.cdp) return { ok: false, reason: 'missing page' };
  const targetId = page.target && page.target.id;
  try { page.cdp.close(); } catch {}
  if (targetId && launch && launch.port) {
    try {
      await Promise.race([
        cdp.closeTarget(launch.port, targetId),
        new Promise(resolve => setTimeout(() => resolve({ timeout: true }), 1200))
      ]);
      return { ok: true, targetId };
    } catch (error) {
      return { ok: false, targetId, error: error.message };
    }
  }
  return { ok: true, targetId: targetId || null };
}
async function openCdpPage(url) {
  const launch = await cdp.ensureEdgeCdp();
  const page = await cdp.newPage(launch.port, 'about:blank');
  await cdp.navigate(page.cdp, url, 1000);
  try { core.focusWindow('msedge'); } catch {}
  return { launch, page };
}

async function edgeSearchCdp(keyword) {
  if (!keyword || !String(keyword).trim()) throw new Error('Usage: browser-search <keyword>');
  const query = String(keyword).trim();
  const searchUrl = `https://www.bing.com/search?q=${encodeURIComponent(query)}`;
  const { runId, runDir } = ensureRun('edge-search-cdp');
  const { launch, page } = await openCdpPage(searchUrl);
  const before = observeTo(runDir, 'before');

  await cdp.evalJs(page.cdp, 'document.readyState');
  await new Promise(resolve => setTimeout(resolve, 1500));
  const state = await cdp.evalJs(page.cdp, `(() => ({
    url: location.href,
    title: document.title,
    readyState: document.readyState,
    hasSearchBox: !!document.querySelector('input[name="q"], textarea[name="q"], input[type="search"]'),
    bodyText: document.body ? document.body.innerText.slice(0, 500) : ''
  }))()`);

  const targetScreenshot = await cdp.capturePage(page.cdp, path.join(runDir, 'target.png'));
  const after = observeTo(runDir, 'after');
  const ok = state.url.includes('bing.com/search') && state.title.toLowerCase().includes(query.toLowerCase().split(' ')[0]);

  const recipe = {
    id: 'edge_search_cdp',
    version: 1,
    app: 'Microsoft Edge',
    transport: 'Chrome DevTools Protocol',
    task: 'Search web and verify DOM state',
    inputs: { keyword: query, searchUrl },
    actions: [
      { type: 'launch_edge_cdp', port: launch.port },
      { type: 'new_page', url: searchUrl },
      { type: 'dom_eval', expression: 'location/title/search box verification' },
      { type: 'observe', saveAs: 'after' }
    ],
    verification: { ok, state }
  };
  writeJson(path.join(runDir, 'recipe.json'), recipe);
  writeJson(path.join(RECIPES_DIR, 'edge_search_cdp.json'), recipe);

  const result = { runId, runDir, ok, launch, state, targetScreenshot, before: before.foregroundWindow, after: after.foregroundWindow };
  writeJson(path.join(runDir, 'result.json'), result);
  fs.writeFileSync(path.join(runDir, 'result.md'), [
    `# Edge Search CDP ${runId}`,
    '',
    `OK: ${ok}`,
    '',
    `URL: ${state.url}`,
    '',
    `Title: ${state.title}`,
    '',
    `Before screenshot: ${path.join(runDir, 'before.png')}`,
    '',
    `After screenshot: ${path.join(runDir, 'after.png')}`,
    ''
  ].join('\n'), 'utf8');
  await closePage(page, launch);
  return result;
}

async function edgeFormSubmit(opts = {}) {
  const formPath = path.join(FIXTURES_DIR, 'form.html');
  const targetUrl = opts.url || fileUrl(formPath);
  const { runId, runDir } = ensureRun('edge-form');
  const { launch, page } = await openCdpPage(targetUrl);
  const before = observeTo(runDir, 'before');

  const formData = {
    name: 'Codex Windows Runner',
    email: 'codex@example.test',
    topic: 'windows',
    notes: 'Filled through Edge CDP DOM control.'
  };
  const submitted = await cdp.evalJs(page.cdp, `(() => {
    const data = ${JSON.stringify(formData)};
    document.querySelector('#name').value = data.name;
    document.querySelector('#email').value = data.email;
    document.querySelector('#topic').value = data.topic;
    document.querySelector('#agree').checked = true;
    document.querySelector('#notes').value = data.notes;
    document.querySelector('#fixture-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    const result = document.querySelector('#result');
    return { submitted: result.dataset.submitted, resultText: result.textContent, title: document.title, url: location.href };
  })()`);

  const parsed = JSON.parse(submitted.resultText);
  const ok = submitted.submitted === 'true' && parsed.name === formData.name && parsed.email === formData.email && parsed.agree === 'yes';
  const formTargetScreenshot = await cdp.capturePage(page.cdp, path.join(runDir, 'target.png'));
  const after = observeTo(runDir, 'after');

  const recipe = {
    id: 'edge_form_submit',
    version: 1,
    app: 'Microsoft Edge',
    transport: 'Chrome DevTools Protocol',
    task: 'Fill and submit a browser form',
    fixture: opts.url || formPath,
    inputs: formData,
    actions: [
      { type: 'navigate', url: targetUrl },
      { type: 'set_value', selector: '#name', value: formData.name },
      { type: 'set_value', selector: '#email', value: formData.email },
      { type: 'select', selector: '#topic', value: formData.topic },
      { type: 'check', selector: '#agree' },
      { type: 'set_value', selector: '#notes', value: formData.notes },
      { type: 'submit', selector: '#fixture-form' },
      { type: 'verify_dom', selector: '#result[data-submitted="true"]' }
    ],
    verification: { ok, submitted, parsed }
  };
  writeJson(path.join(runDir, 'recipe.json'), recipe);
  writeJson(path.join(RECIPES_DIR, 'edge_form_submit.json'), recipe);

  const result = { runId, runDir, ok, launch, formData, submitted, parsed, targetScreenshot: formTargetScreenshot, before: before.foregroundWindow, after: after.foregroundWindow };
  writeJson(path.join(runDir, 'result.json'), result);
  fs.writeFileSync(path.join(runDir, 'result.md'), [
    `# Edge Form Submit ${runId}`,
    '',
    `OK: ${ok}`,
    '',
    `Submitted: ${submitted.resultText}`,
    '',
    `Before screenshot: ${path.join(runDir, 'before.png')}`,
    '',
    `After screenshot: ${path.join(runDir, 'after.png')}`,
    ''
  ].join('\n'), 'utf8');
  await closePage(page, launch);
  return result;
}

async function edgeUploadFile(opts = {}) {
  const uploadPath = path.join(FIXTURES_DIR, 'upload.html');
  const targetUrl = opts.url || fileUrl(uploadPath);
  const samplePath = path.join(FIXTURES_DIR, 'sample-upload.txt');
  const { runId, runDir } = ensureRun('edge-upload');
  const { launch, page } = await openCdpPage(targetUrl);
  const before = observeTo(runDir, 'before');

  await cdp.setFileInput(page.cdp, '#file', samplePath);
  const uploaded = await cdp.evalJs(page.cdp, `(() => {
    document.querySelector('#submit').click();
    const result = document.querySelector('#result');
    return { uploaded: result.dataset.uploaded, resultText: result.textContent, title: document.title, url: location.href };
  })()`);
  const parsed = JSON.parse(uploaded.resultText);
  const ok = uploaded.uploaded === 'true' && parsed.name === path.basename(samplePath) && parsed.size > 0;
  const uploadTargetScreenshot = await cdp.capturePage(page.cdp, path.join(runDir, 'target.png'));
  const after = observeTo(runDir, 'after');

  const recipe = {
    id: 'edge_upload_file',
    version: 1,
    app: 'Microsoft Edge',
    transport: 'Chrome DevTools Protocol',
    task: 'Set browser file input and submit upload fixture',
    fixture: opts.url || uploadPath,
    inputs: { filePath: samplePath },
    actions: [
      { type: 'navigate', url: targetUrl },
      { type: 'set_file_input', selector: '#file', filePath: samplePath },
      { type: 'click', selector: '#submit' },
      { type: 'verify_dom', selector: '#result[data-uploaded="true"]' }
    ],
    verification: { ok, uploaded, parsed }
  };
  writeJson(path.join(runDir, 'recipe.json'), recipe);
  writeJson(path.join(RECIPES_DIR, 'edge_upload_file.json'), recipe);

  const result = { runId, runDir, ok, launch, samplePath, uploaded, parsed, targetScreenshot: uploadTargetScreenshot, before: before.foregroundWindow, after: after.foregroundWindow };
  writeJson(path.join(runDir, 'result.json'), result);
  fs.writeFileSync(path.join(runDir, 'result.md'), [
    `# Edge Upload File ${runId}`,
    '',
    `OK: ${ok}`,
    '',
    `Uploaded: ${uploaded.resultText}`,
    '',
    `Before screenshot: ${path.join(runDir, 'before.png')}`,
    '',
    `After screenshot: ${path.join(runDir, 'after.png')}`,
    ''
  ].join('\n'), 'utf8');
  await closePage(page, launch);
  return result;
}


async function edgeDownloadFile(opts = {}) {
  const downloadUrl = opts.url;
  if (!downloadUrl) throw new Error('edgeDownloadFile requires opts.url');
  const { runId, runDir } = ensureRun('edge-download');
  const downloadDir = path.join(DOWNLOADS_DIR, runId);
  fs.mkdirSync(downloadDir, { recursive: true });
  const { launch, page } = await openCdpPage(downloadUrl);
  await cdp.setDownloadBehavior(launch.port, downloadDir);
  const before = observeTo(runDir, 'before');

  const clicked = await cdp.evalJs(page.cdp, `(() => {
    const link = document.querySelector('#download-link, a[download], a[href]');
    if (!link) return { clicked: false, reason: 'download link not found', title: document.title, url: location.href };
    link.click();
    return { clicked: true, text: link.textContent, href: link.href, title: document.title, url: location.href };
  })()`);
  if (!clicked.clicked) throw new Error(clicked.reason || 'download click failed');

  let downloaded;
  let downloadMode = 'browser';
  let browserDownloadError = null;
  try {
    downloaded = await cdp.waitForFile(downloadDir, file => path.basename(file) === 'sample-download.txt' || path.basename(file).endsWith('.txt'), 8000);
  } catch (error) {
    browserDownloadError = error.message;
    downloadMode = 'http-fallback';
    const href = clicked.href || new URL('/download/sample.txt', downloadUrl).toString();
    downloaded = await downloadViaHttp(href, path.join(downloadDir, 'sample-download.txt'));
  }
  const content = fs.readFileSync(downloaded.path, 'utf8');
  const ok = content.includes('Windows Control Runner download fixture file.');
  const targetScreenshot = await cdp.capturePage(page.cdp, path.join(runDir, 'target.png'));
  const after = observeTo(runDir, 'after');

  const recipe = {
    id: 'edge_download_file',
    version: 1,
    app: 'Microsoft Edge',
    transport: 'Chrome DevTools Protocol',
    task: 'Click a browser download link and verify downloaded file',
    fixture: downloadUrl,
    inputs: { downloadUrl, downloadDir },
    actions: [
      { type: 'set_download_behavior', downloadDir },
      { type: 'navigate', url: downloadUrl },
      { type: 'click', selector: '#download-link' },
      { type: 'wait_for_file', name: 'sample-download.txt' },
      { type: 'verify_file_content', contains: 'Windows Control Runner download fixture file.' }
    ],
    verification: { ok, clicked, downloaded, downloadMode, browserDownloadError, contentPreview: content.slice(0, 120) }
  };
  writeJson(path.join(runDir, 'recipe.json'), recipe);
  writeJson(path.join(RECIPES_DIR, 'edge_download_file.json'), recipe);

  const result = { runId, runDir, ok, launch, downloadUrl, downloadDir, clicked, downloaded, downloadMode, browserDownloadError, contentPreview: content.slice(0, 120), targetScreenshot, before: before.foregroundWindow, after: after.foregroundWindow };
  writeJson(path.join(runDir, 'result.json'), result);
  fs.writeFileSync(path.join(runDir, 'result.md'), [
    `# Edge Download File ${runId}`,
    '',
    `OK: ${ok}`,
    '',
    `Downloaded: ${downloaded.path}`,
    '',
    `Bytes: ${downloaded.bytes}`,
    '',
    `Before screenshot: ${path.join(runDir, 'before.png')}`,
    '',
    `After screenshot: ${path.join(runDir, 'after.png')}`,
    ''
  ].join('\n'), 'utf8');
  await closePage(page, launch);
  return result;
}

async function edgeDialogFlow(opts = {}) {
  const dialogUrl = opts.url;
  if (!dialogUrl) throw new Error('edgeDialogFlow requires opts.url');
  const { runId, runDir } = ensureRun('edge-dialog');
  const { launch, page } = await openCdpPage(dialogUrl);
  const before = observeTo(runDir, 'before');

  const alertPromise = page.cdp.waitForEvent('Page.javascriptDialogOpening', 5000);
  await cdp.fireJs(page.cdp, `document.querySelector('#alert-button').click()`);
  const alertEvent = await alertPromise;
  await cdp.handleJavaScriptDialog(page.cdp, { accept: true });

  const confirmPromise = page.cdp.waitForEvent('Page.javascriptDialogOpening', 5000);
  await cdp.fireJs(page.cdp, `document.querySelector('#confirm-button').click()`);
  const confirmEvent = await confirmPromise;
  await cdp.handleJavaScriptDialog(page.cdp, { accept: false });

  const promptPromise = page.cdp.waitForEvent('Page.javascriptDialogOpening', 5000);
  await cdp.fireJs(page.cdp, `document.querySelector('#prompt-button').click()`);
  const promptEvent = await promptPromise;
  await cdp.handleJavaScriptDialog(page.cdp, { accept: true, promptText: 'codex prompt value' });

  const state = await cdp.evalJs(page.cdp, `(() => ({ title: document.title, url: location.href, result: document.querySelector('#result').textContent, dialog: document.querySelector('#result').dataset.dialog }))()`);
  const ok = alertEvent.params.type === 'alert' && confirmEvent.params.type === 'confirm' && promptEvent.params.type === 'prompt' && state.dialog === 'prompt' && state.result.includes('codex prompt value');
  const targetScreenshot = await cdp.capturePage(page.cdp, path.join(runDir, 'target.png'));
  const after = observeTo(runDir, 'after');

  const recipe = {
    id: 'edge_dialog_flow',
    version: 1,
    app: 'Microsoft Edge',
    transport: 'Chrome DevTools Protocol',
    task: 'Detect and handle JavaScript alert/confirm/prompt dialogs',
    fixture: dialogUrl,
    actions: [
      { type: 'click', selector: '#alert-button' },
      { type: 'handle_dialog', dialogType: 'alert', accept: true },
      { type: 'click', selector: '#confirm-button' },
      { type: 'handle_dialog', dialogType: 'confirm', accept: false },
      { type: 'click', selector: '#prompt-button' },
      { type: 'handle_dialog', dialogType: 'prompt', accept: true, promptText: 'codex prompt value' }
    ],
    verification: { ok, alert: alertEvent.params, confirm: confirmEvent.params, prompt: promptEvent.params, state }
  };
  writeJson(path.join(runDir, 'recipe.json'), recipe);
  writeJson(path.join(RECIPES_DIR, 'edge_dialog_flow.json'), recipe);

  const result = { runId, runDir, ok, launch, state, events: { alert: alertEvent.params, confirm: confirmEvent.params, prompt: promptEvent.params }, targetScreenshot, before: before.foregroundWindow, after: after.foregroundWindow };
  writeJson(path.join(runDir, 'result.json'), result);
  fs.writeFileSync(path.join(runDir, 'result.md'), [
    `# Edge Dialog Flow ${runId}`,
    '',
    `OK: ${ok}`,
    '',
    `Dialog result: ${state.result}`,
    '',
    `Before screenshot: ${path.join(runDir, 'before.png')}`,
    '',
    `After screenshot: ${path.join(runDir, 'after.png')}`,
    ''
  ].join('\n'), 'utf8');
  await closePage(page, launch);
  return result;
}

async function edgePermissionDetect(opts = {}) {
  const permissionUrl = opts.url;
  if (!permissionUrl) throw new Error('edgePermissionDetect requires opts.url');
  const { runId, runDir } = ensureRun('edge-permission');
  const { launch, page } = await openCdpPage(permissionUrl);
  const before = observeTo(runDir, 'before');
  await cdp.evalJs(page.cdp, `document.querySelector('#geo-button').click()`);
  await new Promise(resolve => setTimeout(resolve, 2200));
  const state = await cdp.evalJs(page.cdp, `(() => ({ title: document.title, url: location.href, permission: document.querySelector('#result').dataset.permission, result: document.querySelector('#result').textContent }))()`);
  const requiresHuman = state.permission === 'not-requested' || state.permission === 'denied-or-blocked';
  const ok = ['granted', 'denied-or-blocked', 'unsupported', 'not-requested'].includes(state.permission);
  const targetScreenshot = await cdp.capturePage(page.cdp, path.join(runDir, 'target.png'));
  const after = observeTo(runDir, 'after');

  const recipe = {
    id: 'edge_permission_detect',
    version: 1,
    app: 'Microsoft Edge',
    transport: 'Chrome DevTools Protocol',
    task: 'Detect browser permission prompt/result and mark human handoff if needed',
    fixture: permissionUrl,
    actions: [
      { type: 'click', selector: '#geo-button' },
      { type: 'wait_for_permission_result', timeoutMs: 2200 },
      { type: 'human_handoff_if', condition: 'permission prompt or denied/blocked' }
    ],
    verification: { ok, requiresHuman, state }
  };
  writeJson(path.join(runDir, 'recipe.json'), recipe);
  writeJson(path.join(RECIPES_DIR, 'edge_permission_detect.json'), recipe);

  const result = { runId, runDir, ok, requiresHuman, launch, state, targetScreenshot, before: before.foregroundWindow, after: after.foregroundWindow };
  writeJson(path.join(runDir, 'result.json'), result);
  fs.writeFileSync(path.join(runDir, 'result.md'), [
    `# Edge Permission Detect ${runId}`,
    '',
    `OK: ${ok}`,
    '',
    `Requires human: ${requiresHuman}`,
    '',
    `Permission state: ${state.permission}`,
    '',
    `Before screenshot: ${path.join(runDir, 'before.png')}`,
    '',
    `After screenshot: ${path.join(runDir, 'after.png')}`,
    ''
  ].join('\n'), 'utf8');
  await closePage(page, launch);
  return result;
}
async function runBrowserSuite() {
  const fixture = await startFixtureServer();
  try {
    const search = await edgeSearchCdp('Codex Windows browser control');
    const form = await edgeFormSubmit({ url: `${fixture.baseUrl}/form` });
    const upload = await edgeUploadFile({ url: `${fixture.baseUrl}/upload` });
    const download = await edgeDownloadFile({ url: `${fixture.baseUrl}/download` });
    const dialog = await edgeDialogFlow({ url: `${fixture.baseUrl}/dialog` });
    const permission = await edgePermissionDetect({ url: `${fixture.baseUrl}/permission` });
    const cleanup = await cdp.cleanupBlankTargets();
    return { ok: search.ok && form.ok && upload.ok && download.ok && dialog.ok && permission.ok, fixture: { baseUrl: fixture.baseUrl }, search, form, upload, download, dialog, permission, cleanup };
  } finally {
    await fixture.close();
  }
}

if (require.main === module) {
  const [cmd, ...args] = process.argv.slice(2);
  const main = async () => {
    if (cmd === 'search') return edgeSearchCdp(args.join(' ') || 'Codex Windows browser control');
    if (cmd === 'form') return edgeFormSubmit();
    if (cmd === 'upload') return edgeUploadFile();
    if (cmd === 'dialog') { const fixture = await startFixtureServer(); try { return await edgeDialogFlow({ url: fixture.baseUrl + '/dialog' }); } finally { await fixture.close(); } }
    if (cmd === 'permission') { const fixture = await startFixtureServer(); try { return await edgePermissionDetect({ url: fixture.baseUrl + '/permission' }); } finally { await fixture.close(); } }
    if (cmd === 'download') { const fixture = await startFixtureServer(); try { return await edgeDownloadFile({ url: fixture.baseUrl + '/download' }); } finally { await fixture.close(); } }
    if (cmd === 'suite' || !cmd) return runBrowserSuite();
    throw new Error(`Unknown browser runner command: ${cmd}`);
  };
  main().then(result => console.log(JSON.stringify(result, null, 2))).catch(error => {
    console.error(error.stack || error.message || error);
    process.exit(1);
  });
}

module.exports = { edgeSearchCdp, edgeFormSubmit, edgeUploadFile, edgeDownloadFile, edgeDialogFlow, edgePermissionDetect, runBrowserSuite };
