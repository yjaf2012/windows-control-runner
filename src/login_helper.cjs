const path = require('path');
const fs = require('fs');
const cdp = require('./edge_cdp.cjs');

const ROOT = path.join(__dirname, '..');
const RUNS_DIR = path.join(ROOT, 'runs');

function stamp() {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

async function openLogin(url, opts = {}) {
  const runDir = path.join(RUNS_DIR, `login-open-${stamp()}`);
  fs.mkdirSync(runDir, { recursive: true });
  const launch = await cdp.ensureEdgeCdp({ launchTimeoutMs: 10000 });
  const page = await cdp.newPage(launch.port, url);
  await cdp.navigate(page.cdp, url, opts.waitMs || 5000);
  const state = await cdp.evalJs(page.cdp, `(() => ({ url: location.href, title: document.title, text: document.body ? document.body.innerText.slice(0, 2000) : '' }))()`);
  const screenshot = await cdp.capturePage(page.cdp, path.join(runDir, 'target.png'));
  const result = { runDir, profileDir: cdp.EDGE_PROFILE_DIR, url, launch, state, screenshot, keepOpen: true };
  fs.writeFileSync(path.join(runDir, 'result.json'), JSON.stringify(result, null, 2), 'utf8');
  return result;
}

async function checkDoubaoLogin() {
  const runDir = path.join(RUNS_DIR, `doubao-login-check-${stamp()}`);
  fs.mkdirSync(runDir, { recursive: true });
  const launch = await cdp.ensureEdgeCdp({ launchTimeoutMs: 10000 });
  const page = await cdp.newPage(launch.port, 'https://www.doubao.com/chat/');
  await cdp.navigate(page.cdp, 'https://www.doubao.com/chat/', 5000);
  await new Promise(resolve => setTimeout(resolve, 2500));
  const state = await cdp.evalJs(page.cdp, `(() => {
    const text = document.body ? document.body.innerText : '';
    return {
      url: location.href,
      title: document.title,
      text: text.slice(0, 2500),
      hasLoginButton: text.includes('登录'),
      hasPhoneLogin: text.includes('+86') || text.includes('下一步'),
      hasUserSignals: !text.includes('登录') && (text.includes('新对话') || text.includes('发消息')),
      fileInputs: document.querySelectorAll('input[type=file]').length,
      textareas: document.querySelectorAll('textarea').length
    };
  })()`);
  const loggedIn = !state.hasLoginButton && !state.hasPhoneLogin;
  const screenshot = await cdp.capturePage(page.cdp, path.join(runDir, 'target.png'));
  const result = { runDir, profileDir: cdp.EDGE_PROFILE_DIR, loggedIn, launch, state, screenshot };
  fs.writeFileSync(path.join(runDir, 'result.json'), JSON.stringify(result, null, 2), 'utf8');
  try { page.cdp.close(); } catch {}
  try { await Promise.race([cdp.closeTarget(launch.port, page.target.id), new Promise(resolve => setTimeout(resolve, 1200))]); } catch {}
  return result;
}

if (require.main === module) {
  const [cmd, url] = process.argv.slice(2);
  const main = async () => {
    if (cmd === 'open') return openLogin(url || 'https://www.doubao.com/chat/');
    if (cmd === 'doubao-check') return checkDoubaoLogin();
    throw new Error('Usage: node src/login_helper.cjs open <url> | doubao-check');
  };
  main().then(result => console.log(JSON.stringify(result, null, 2))).catch(error => {
    console.error(error.stack || error.message || error);
    process.exit(1);
  });
}

module.exports = { openLogin, checkDoubaoLogin };