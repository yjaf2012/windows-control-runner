const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const FIXTURES_DIR = path.join(ROOT, 'examples', 'browser-fixtures');

function send(res, status, headers, body) {
  res.writeHead(status, headers);
  res.end(body);
}

function readFixture(name) {
  return fs.readFileSync(path.join(FIXTURES_DIR, name));
}

function startFixtureServer(opts = {}) {
  const preferredPort = opts.port || 0;
  const sockets = new Set();
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/' || url.pathname === '/index') {
      return send(res, 200, { 'content-type': 'text/html; charset=utf-8' }, '<h1>Windows Control Runner Browser Fixtures</h1><ul><li><a href="/form">Form</a></li><li><a href="/upload">Upload</a></li><li><a href="/download">Download</a></li><li><a href="/dialog">Dialog</a></li><li><a href="/permission">Permission</a></li></ul>');
    }
    if (url.pathname === '/form') {
      return send(res, 200, { 'content-type': 'text/html; charset=utf-8' }, readFixture('form.html'));
    }
    if (url.pathname === '/upload') {
      return send(res, 200, { 'content-type': 'text/html; charset=utf-8' }, readFixture('upload.html'));
    }
    if (url.pathname === '/dialog') {
      return send(res, 200, { 'content-type': 'text/html; charset=utf-8' }, '<!doctype html><meta charset="utf-8"><title>Dialog Fixture</title><h1>Dialog Fixture</h1><button id="alert-button">Alert</button><button id="confirm-button">Confirm</button><button id="prompt-button">Prompt</button><div id="result" data-dialog="none">Waiting</div><script>const r=document.getElementById("result");document.getElementById("alert-button").onclick=()=>{alert("WCR alert fixture");r.dataset.dialog="alert";r.textContent="alert handled"};document.getElementById("confirm-button").onclick=()=>{const ok=confirm("WCR confirm fixture");r.dataset.dialog="confirm";r.textContent="confirm="+ok};document.getElementById("prompt-button").onclick=()=>{const value=prompt("WCR prompt fixture","default");r.dataset.dialog="prompt";r.textContent="prompt="+value};</script>');
    }
    if (url.pathname === '/permission') {
      return send(res, 200, { 'content-type': 'text/html; charset=utf-8' }, '<!doctype html><meta charset="utf-8"><title>Permission Fixture</title><h1>Permission Fixture</h1><button id="geo-button">Request geolocation</button><div id="result" data-permission="not-requested">Waiting</div><script>const r=document.getElementById("result");document.getElementById("geo-button").onclick=()=>{if(!navigator.geolocation){r.dataset.permission="unsupported";r.textContent="unsupported";return;}navigator.geolocation.getCurrentPosition(()=>{r.dataset.permission="granted";r.textContent="granted"},err=>{r.dataset.permission="denied-or-blocked";r.textContent=err.code+":"+err.message},{timeout:1500});};</script>');
    }
    if (url.pathname === '/download') {
      return send(res, 200, { 'content-type': 'text/html; charset=utf-8' }, '<!doctype html><meta charset="utf-8"><title>Download Fixture</title><h1>Download Fixture</h1><a id="download-link" href="/download/sample.txt" download>Download sample</a><div id="result">Waiting for download</div><script>document.getElementById("download-link").addEventListener("click",()=>{document.getElementById("result").textContent="Download requested";});</script>');
    }
    if (url.pathname === '/doudian') {
      return send(res, 200, { 'content-type': 'text/html; charset=utf-8' }, readFixture('doudian.html'));
    }
    if (url.pathname === '/download/sample.txt') {
      const body = Buffer.from('Windows Control Runner download fixture file.\n', 'utf8');
      return send(res, 200, {
        'content-type': 'text/plain; charset=utf-8',
        'content-length': String(body.length),
        'content-disposition': 'attachment; filename="sample-download.txt"'
      }, body);
    }
    return send(res, 404, { 'content-type': 'text/plain; charset=utf-8' }, 'not found');
  });

  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.on('connection', socket => {
      sockets.add(socket);
      socket.on('close', () => sockets.delete(socket));
    });
    server.listen(preferredPort, '127.0.0.1', () => {
      const address = server.address();
      resolve({
        server,
        port: address.port,
        baseUrl: `http://127.0.0.1:${address.port}`,
        close: () => new Promise(done => {
          for (const socket of sockets) socket.destroy();
          server.close(() => done());
        })
      });
    });
  });
}

module.exports = { startFixtureServer };