const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const EDGE_PROFILE_DIR = path.join(ROOT, '.edge-cdp-profile');

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function findEdgePath() {
  const candidates = [
    process.env['ProgramFiles(x86)'] && path.join(process.env['ProgramFiles(x86)'], 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Microsoft', 'Edge', 'Application', 'msedge.exe')
  ].filter(Boolean);
  return candidates.find(p => fs.existsSync(p)) || 'msedge.exe';
}

function httpJson(port, requestPath, method = 'GET') {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: requestPath, method }, res => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          reject(new Error(`HTTP ${res.statusCode} ${requestPath}: ${body.slice(0, 200)}`));
          return;
        }
        try {
          resolve(JSON.parse(body));
        } catch (error) {
          reject(new Error(`Invalid JSON from ${requestPath}: ${error.message}`));
        }
      });
    });
    req.on('error', reject);
    req.end();
  });
}


async function ensureEdgeCdp(opts = {}) {
  const port = opts.port || 9222;
  try {
    const version = await waitForCdp(port, opts.existingTimeoutMs || 500);
    return { port, edge: findEdgePath(), profileDir: EDGE_PROFILE_DIR, pid: null, args: [], reused: true, version };
  } catch {}
  const launch = launchEdgeCdp({ port });
  const version = await waitForCdp(port, opts.launchTimeoutMs || 8000);
  return { ...launch, reused: false, version };
}

async function listTargets(port = 9222) {
  return await httpJson(port, '/json/list');
}

async function cleanupBlankTargets(port = 9222) {
  const targets = await listTargets(port).catch(() => []);
  const blanks = targets.filter(t => t.type === 'page' && t.url === 'about:blank');
  const closed = [];
  for (const target of blanks) {
    try {
      await closeTarget(port, target.id);
      closed.push(target.id);
    } catch {}
  }
  return { closedCount: closed.length, closed };
}
async function waitForCdp(port, timeoutMs = 8000) {
  const start = Date.now();
  let lastError;
  while (Date.now() - start < timeoutMs) {
    try {
      return await httpJson(port, '/json/version');
    } catch (error) {
      lastError = error;
      await new Promise(resolve => setTimeout(resolve, 250));
    }
  }
  throw lastError || new Error(`CDP did not become ready on port ${port}`);
}

function launchEdgeCdp(opts = {}) {
  const port = opts.port || 9222;
  const edge = findEdgePath();
  fs.mkdirSync(EDGE_PROFILE_DIR, { recursive: true });
  const args = [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${EDGE_PROFILE_DIR}`,
    '--no-first-run',
    '--no-default-browser-check',
    'about:blank'
  ];
  const child = spawn(edge, args, { detached: true, stdio: 'ignore' });
  child.unref();
  return { port, edge, profileDir: EDGE_PROFILE_DIR, pid: child.pid, args };
}

function wsFrame(payload) {
  const data = Buffer.from(payload);
  const len = data.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[1] = 0x80 | len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[1] = 0x80 | 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[1] = 0x80 | 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  header[0] = 0x81;
  const mask = crypto.randomBytes(4);
  const masked = Buffer.alloc(data.length);
  for (let i = 0; i < data.length; i++) masked[i] = data[i] ^ mask[i % 4];
  return Buffer.concat([header, mask, masked]);
}

function decodeFrames(buffer) {
  const messages = [];
  let offset = 0;
  while (offset + 2 <= buffer.length) {
    const first = buffer[offset];
    const second = buffer[offset + 1];
    const opcode = first & 0x0f;
    let len = second & 0x7f;
    let cursor = offset + 2;
    if (len === 126) {
      if (cursor + 2 > buffer.length) break;
      len = buffer.readUInt16BE(cursor);
      cursor += 2;
    } else if (len === 127) {
      if (cursor + 8 > buffer.length) break;
      len = Number(buffer.readBigUInt64BE(cursor));
      cursor += 8;
    }
    const masked = (second & 0x80) !== 0;
    let mask;
    if (masked) {
      if (cursor + 4 > buffer.length) break;
      mask = buffer.slice(cursor, cursor + 4);
      cursor += 4;
    }
    if (cursor + len > buffer.length) break;
    let payload = buffer.slice(cursor, cursor + len);
    if (masked) {
      const unmasked = Buffer.alloc(payload.length);
      for (let i = 0; i < payload.length; i++) unmasked[i] = payload[i] ^ mask[i % 4];
      payload = unmasked;
    }
    offset = cursor + len;
    if (opcode === 1) messages.push(payload.toString('utf8'));
    if (opcode === 8) messages.push('__CLOSE__');
  }
  return { messages, rest: buffer.slice(offset) };
}

class CdpConnection {
  constructor(wsUrl) {
    this.wsUrl = new URL(wsUrl);
    this.socket = null;
    this.nextId = 1;
    this.pending = new Map();
    this.events = [];
    this.buffer = Buffer.alloc(0);
  }

  connect() {
    return new Promise((resolve, reject) => {
      const key = crypto.randomBytes(16).toString('base64');
      const net = require('net');
      const socket = net.createConnection({ host: this.wsUrl.hostname, port: Number(this.wsUrl.port) }, () => {
        const req = [
          `GET ${this.wsUrl.pathname}${this.wsUrl.search} HTTP/1.1`,
          `Host: ${this.wsUrl.host}`,
          'Upgrade: websocket',
          'Connection: Upgrade',
          `Sec-WebSocket-Key: ${key}`,
          'Sec-WebSocket-Version: 13',
          '',
          ''
        ].join('\r\n');
        socket.write(req);
      });
      let handshake = Buffer.alloc(0);
      let handshaken = false;
      socket.on('data', chunk => {
        if (!handshaken) {
          handshake = Buffer.concat([handshake, chunk]);
          const marker = handshake.indexOf('\r\n\r\n');
          if (marker === -1) return;
          const header = handshake.slice(0, marker).toString('utf8');
          if (!header.includes(' 101 ')) {
            reject(new Error(`WebSocket handshake failed: ${header.split('\r\n')[0]}`));
            socket.destroy();
            return;
          }
          handshaken = true;
          this.socket = socket;
          const rest = handshake.slice(marker + 4);
          if (rest.length) this._handleData(rest);
          resolve(this);
          return;
        }
        this._handleData(chunk);
      });
      socket.on('error', error => {
        for (const item of this.pending.values()) item.reject(error);
        this.pending.clear();
        reject(error);
      });
      socket.on('close', () => {
        for (const item of this.pending.values()) item.reject(new Error('WebSocket closed'));
        this.pending.clear();
      });
    });
  }

  _handleData(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    const decoded = decodeFrames(this.buffer);
    this.buffer = decoded.rest;
    for (const raw of decoded.messages) {
      if (raw === '__CLOSE__') continue;
      let msg;
      try { msg = JSON.parse(raw); } catch { continue; }
      if (msg.id && this.pending.has(msg.id)) {
        const item = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) item.reject(new Error(`${msg.error.message || 'CDP error'} ${JSON.stringify(msg.error)}`));
        else item.resolve(msg.result || {});
      } else if (msg.method) {
        this.events.push(msg);
      }
    }
  }

  send(method, params = {}, timeoutMs = 8000) {
    const id = this.nextId++;
    const payload = JSON.stringify({ id, method, params });
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: value => { clearTimeout(timer); resolve(value); },
        reject: error => { clearTimeout(timer); reject(error); }
      });
      this.socket.write(wsFrame(payload));
    });
  }

  waitForEvent(method, timeoutMs = 5000) {
    const existingIndex = this.events.findIndex(e => e.method === method);
    if (existingIndex >= 0) return Promise.resolve(this.events.splice(existingIndex, 1)[0]);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`CDP event timeout: ${method}`)), timeoutMs);
      const originalHandle = this._handleData.bind(this);
      this._handleData = chunk => {
        originalHandle(chunk);
        const index = this.events.findIndex(e => e.method === method);
        if (index >= 0) {
          clearTimeout(timer);
          const event = this.events.splice(index, 1)[0];
          this._handleData = originalHandle;
          resolve(event);
        }
      };
    });
  }

  close() {
    if (this.socket) this.socket.end();
  }
}


function browserWsUrl(versionInfo) {
  return versionInfo.webSocketDebuggerUrl;
}

async function connectBrowser(port) {
  const version = await httpJson(port, '/json/version');
  const c = new CdpConnection(browserWsUrl(version));
  await c.connect();
  return c;
}
async function newPage(port, url = 'about:blank') {
  const target = await httpJson(port, `/json/new?${encodeURIComponent(url)}`, 'PUT');
  const browser = await connectBrowser(port);
  await browser.send('Target.activateTarget', { targetId: target.id });
  browser.close();
  const cdp = new CdpConnection(target.webSocketDebuggerUrl);
  await cdp.connect();
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  return { target, cdp };
}


async function closeTarget(port, targetId) {
  const browser = await connectBrowser(port);
  try {
    return await browser.send('Target.closeTarget', { targetId }, 8000);
  } finally {
    browser.close();
  }
}
async function navigate(cdp, url, waitMs = 800) {
  await cdp.send('Page.navigate', { url });
  await new Promise(resolve => setTimeout(resolve, waitMs));
}


async function fireJs(cdp, expression, timeoutMs = 1000) {
  try {
    return await cdp.send('Runtime.evaluate', { expression, awaitPromise: false, returnByValue: false }, timeoutMs);
  } catch (error) {
    return { timeoutOrError: error.message };
  }
}
async function evalJs(cdp, expression, opts = {}) {
  const result = await cdp.send('Runtime.evaluate', {
    expression,
    awaitPromise: opts.awaitPromise !== false,
    returnByValue: opts.returnByValue !== false
  });
  if (result.exceptionDetails) {
    throw new Error(`Runtime exception: ${JSON.stringify(result.exceptionDetails)}`);
  }
  return result.result ? result.result.value : undefined;
}




async function handleJavaScriptDialog(cdp, opts = {}) {
  const accept = opts.accept !== false;
  const promptText = opts.promptText || '';
  return await cdp.send('Page.handleJavaScriptDialog', { accept, promptText }, 8000);
}
async function setDownloadBehavior(port, downloadPath) {
  fs.mkdirSync(downloadPath, { recursive: true });
  const browser = await connectBrowser(port);
  try {
    try {
      return await browser.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath, eventsEnabled: true }, 8000);
    } catch (error) {
      return await browser.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath }, 8000);
    }
  } finally {
    browser.close();
  }
}

async function waitForFile(dir, predicate, timeoutMs = 15000) {
  const start = Date.now();
  let lastFiles = [];
  while (Date.now() - start < timeoutMs) {
    if (fs.existsSync(dir)) {
      const files = fs.readdirSync(dir).map(name => path.join(dir, name));
      lastFiles = files;
      const match = files.find(file => {
        const base = path.basename(file);
        if (base.endsWith('.crdownload') || base.endsWith('.tmp')) return false;
        return predicate(file);
      });
      if (match) {
        const first = fs.statSync(match).size;
        await new Promise(resolve => setTimeout(resolve, 250));
        const second = fs.statSync(match).size;
        if (first === second) return { path: match, bytes: second };
      }
    }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error(`Timed out waiting for file in ${dir}. Last files: ${lastFiles.map(f => path.basename(f)).join(', ')}`);
}
async function capturePage(cdp, outPath) {
  try {
    await cdp.send('Page.bringToFront', {}, 8000).catch(() => ({}));
    await new Promise(resolve => setTimeout(resolve, 300));
    const result = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true }, 30000);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, Buffer.from(result.data, 'base64'));
    return { ok: true, path: outPath, bytes: fs.statSync(outPath).size };
  } catch (error) {
    return { ok: false, path: outPath, error: error.message };
  }
}
async function setFileInput(cdp, selector, filePath) {
  const doc = await cdp.send('DOM.getDocument', { depth: -1, pierce: true });
  const q = await cdp.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector });
  if (!q.nodeId) throw new Error(`File input not found: ${selector}`);
  await cdp.send('DOM.setFileInputFiles', { nodeId: q.nodeId, files: [filePath] });
}



/**
 * waitForSelector - poll DOM until element matching selector appears
 */
async function waitForSelector(cdp, selector, timeoutMs, opts) {
  timeoutMs = timeoutMs || 10000;
  opts = opts || {};
  const start = Date.now();
  let lastError;
  while (Date.now() - start < timeoutMs) {
    try {
      const doc = await cdp.send("DOM.getDocument", { depth: -1, pierce: true });
      const q = await cdp.send("DOM.querySelector", { nodeId: doc.root.nodeId, selector });
      if (q.nodeId) {
        if (opts.visible) {
          const rect = await cdp.send("DOM.getBoxModel", { nodeId: q.nodeId });
          if (rect && rect.model && rect.model.width > 0 && rect.model.height > 0) return { ok: true, nodeId: q.nodeId };
        } else {
          return { ok: true, nodeId: q.nodeId };
        }
      }
    } catch (e) { lastError = e; }
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error( (opts.visible?"visible ":"") + "element not found: " + selector + (lastError ? " (" + lastError.message + ")" : ""));
}

/**
 * scrollTo - scroll element into view
 */
async function scrollTo(cdp, selector) {
  const sel = JSON.stringify(String(selector));
  return await evalJs(cdp, '(function(){var el=document.querySelector(' + sel + ');if(!el)return{ok:false,reason:"not found"};el.scrollIntoView({block:"center",behavior:"instant"});var r=el.getBoundingClientRect();return{ok:true,x:r.x,y:r.y,w:r.width,h:r.height}})()');
}

/**
 * focusElement - focus a specific element via CDP
 */
async function focusElement(cdp, selector) {
  const sel = JSON.stringify(String(selector));
  return await evalJs(cdp, '(function(){var el=document.querySelector(' + sel + ');if(!el)return{ok:false,reason:"not found"};el.focus({preventScroll:false});el.scrollIntoView({block:"center"});var r=el.getBoundingClientRect();return{ok:true,tag:el.tagName,id:el.id||"",rect:{x:r.x,y:r.y,w:r.width,h:r.height}}})()');
}

/**
 * waitForImage - wait for new images with minimum dimensions
 */
async function waitForImage(cdp, opts) {
  opts = opts || {};
  var mw = opts.minWidth || 80;
  var mh = opts.minHeight || 80;
  var timeoutMs = opts.timeoutMs || 60000;
  var eb = opts.excludeBlob !== false ? "1" : "0";
  var start = Date.now();
  while (Date.now() - start < timeoutMs) {
    var expr = "(function(){var mw=" + JSON.stringify(mw) + ",mh=" + JSON.stringify(mh) + ",eb=" + JSON.stringify(eb) + ";var imgs=Array.from(document.images).filter(function(i){var r=i.getBoundingClientRect();var s=i.currentSrc||i.src||'';return r.width>=mw&&r.height>=mh&&(eb!=='1'||!s.startsWith('blob:'))&&!s.includes('avatar')&&!s.includes('logo')&&r.width>0&&r.height>0});var last=imgs[imgs.length-1];return last?{found:true,src:last.currentSrc||last.src,alt:last.alt,rect:{x:last.getBoundingClientRect().x,y:last.getBoundingClientRect().y,w:last.getBoundingClientRect().width,h:last.getBoundingClientRect().height}}:{found:false}})()";
    try {
      var result = await evalJs(cdp, expr);
      if (result && result.found) return { ok: true, image: result };
    } catch (e) {}
    await new Promise(function(r) { setTimeout(r, 1000); });
  }
  throw new Error("waitForImage timed out after " + timeoutMs + "ms");
}




/**
 * focusElement - focus element via CDP
 */
async function focusElement(cdp, selector) {
  const sel = JSON.stringify(String(selector));
  return await evalJs(cdp, "(function(){var el=document.querySelector(" + sel + ");if(!el)return{ok:false,reason:'not found'};el.focus({preventScroll:false});el.scrollIntoView({block:'center'});var r=el.getBoundingClientRect();return{ok:true,tag:el.tagName,id:el.id||'',rect:{x:r.x,y:r.y,w:r.width,h:r.height}}})()");
}

/**
 * listTabs - list visible page targets
 */
async function listTabs(port) {
  const targets = await listTargets(port);
  return targets.filter(t => t.type === "page").map((t,i) => ({ index:i, id:t.id, title:t.title||"", url:(t.url||"").slice(0,200), openerId:t.openerId||"" }));
}

/**
 * newTab - alias for newPage
 */
async function newTab(port, url) {
  return await newPage(port, url);
}

/**
 * switchTab - activate a target by ID
 */
async function switchTab(port, targetId) {
  const browser = await connectBrowser(port);
  try {
    return await browser.send("Target.activateTarget", { targetId });
  } finally { browser.close(); }
}

/**
 * closeTab - close tab
 */
async function closeTab(port, targetId) {
  return await closeTarget(port, targetId);
}

module.exports = {
  EDGE_PROFILE_DIR,
  findEdgePath,
  launchEdgeCdp,
  ensureEdgeCdp,
  waitForCdp,
  httpJson,
  listTargets,
  cleanupBlankTargets,
  CdpConnection,
  newPage, newTab,
  navigate,
  fireJs,
  evalJs,
  handleJavaScriptDialog,
  setDownloadBehavior,
  waitForFile,
  capturePage,
  setFileInput,
  connectBrowser,
  closeTarget, closeTab,
  sleep,
  waitForSelector,
  scrollTo,
  focusElement,
  waitForImage,
  listTabs,
  switchTab
};
