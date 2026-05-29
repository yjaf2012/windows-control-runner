/**
 * llm_agent.cjs - LLM 驱动的自主浏览器代理 (重写版)
 *
 * 修复:
 *   1. 全部文件写入强制 utf8，解决中文乱码
 *   2. type 动作改为 focus + clipboard paste，兼容 React/SPA
 *   3. LLM 配置完全通过环境变量，支持 OpenAI 及任何兼容接口
 *   4. 每步动作后验证页面是否真的变化
 *   5. 执行层复用 task_runner.executeStep，获得重试和恢复能力
 */

'use strict';

const fs   = require('fs');
const path = require('path');
const smartBrowser = require('./smart_browser.cjs');
const cdp  = require('./edge_cdp.cjs');
const { executeStep, pageFingerprint, fingerprintChanged, detectHumanHandoff } = require('./task_runner.cjs');

const ROOT     = path.join(__dirname, '..');
const RUNS_DIR = path.join(ROOT, 'runs');

// ─── LLM 配置 ─────────────────────────────────────────────────────────────
// 使用方式:
//   1. 复制 .env.example 为 .env.local
//   2. 设置 LLM_BASE_URL / LLM_API_KEY / LLM_MODEL
//   3. .env.local 已被 .gitignore 忽略，不会上传到 GitHub
const LLM_BASE_URL_DEFAULT = 'http://127.0.0.1:18888/v1';
const LLM_API_KEY_DEFAULT  = 'local-key';
const LLM_MODEL_DEFAULT    = 'gemini-3-flash';

function loadLocalEnv() {
  const envPath = path.join(ROOT, '.env.local');
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    value = value.replace(/^['"]|['"]$/g, '');
    if (!process.env[key]) process.env[key] = value;
  }
}

loadLocalEnv();

// 读取截图并转为 base64 data URL，供多模态 LLM 使用
function readImageBase64(screenshotPath) {
  try {
    if (!screenshotPath || !fs.existsSync(screenshotPath)) return null;
    const buf = fs.readFileSync(screenshotPath);
    return 'data:image/png;base64,' + buf.toString('base64');
  } catch { return null; }
}

// 构建包含截图的消息 content（文字 + 图片）
function buildContent(text, screenshotPath) {
  const imageData = readImageBase64(screenshotPath);
  if (!imageData) return text; // 没有截图时降级为纯文字
  return [
    { type: 'text', text },
    { type: 'image_url', image_url: { url: imageData } },
  ];
}

function getLLMConfig() {
  return {
    baseUrl: process.env.LLM_BASE_URL || LLM_BASE_URL_DEFAULT,
    apiKey:  process.env.LLM_API_KEY  || LLM_API_KEY_DEFAULT,
    model:   process.env.LLM_MODEL    || LLM_MODEL_DEFAULT,
  };
}

function stamp() {
  const d = new Date(), p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth()+1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

// ─── LLM 调用 ────────────────────────────────────────────────────────────────
function callLLM(messages, opts) {
  opts = opts || {};
  const cfg = getLLMConfig();
  return new Promise((resolve, reject) => {
    const url  = new URL(cfg.baseUrl);
    const body = Buffer.from(JSON.stringify({
      model:       opts.model || cfg.model,
      messages,
      max_tokens:  opts.maxTokens  || 1024,
      temperature: opts.temperature != null ? opts.temperature : 0.2,
    }), 'utf8');

    const reqOpts = {
      hostname: url.hostname,
      port:     parseInt(url.port) || (url.protocol === 'https:' ? 443 : 80),
      path:     url.pathname.replace(/\/$/, '') + '/chat/completions',
      method:   'POST',
      headers:  {
        'Content-Type':   'application/json; charset=utf-8',
        'Authorization':  'Bearer ' + cfg.apiKey,
        'Content-Length': body.length,
      },
    };

    const lib = url.protocol === 'https:' ? require('https') : require('http');
    const req = lib.request(reqOpts, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        try {
          const parsed = JSON.parse(raw);
          if (parsed.error) return reject(new Error(parsed.error.message || JSON.stringify(parsed.error)));
          resolve((parsed.choices?.[0]?.message?.content) || '');
        } catch (e) {
          reject(new Error('LLM parse error: ' + raw.slice(0, 300)));
        }
      });
    });
    req.on('error', reject);
    req.setTimeout(90000, () => { req.destroy(); reject(new Error('LLM timeout')); });
    req.write(body);
    req.end();
  });
}

function extractJSON(text) {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fenced) { try { return JSON.parse(fenced[1].trim()); } catch {} }
  try { return JSON.parse(text.trim()); } catch {}
  const m = text.match(/\{[\s\S]*\}/);
  if (m) { try { return JSON.parse(m[0]); } catch {} }
  return null;
}

// ─── System Prompt ───────────────────────────────────────────────────────────
// Parse goal into a structured field map for reliable form filling
function parseGoalFieldMap(goal) {
  const str = String(goal || '');
  const map = {};
  const quoted = [];
  let m;
  const quoteRe = /['"‘’“”]([^'"‘’“”\n]{1,100})['"‘’“”]/g;
  while ((m = quoteRe.exec(str)) !== null) quoted.push(m[1]);
  map._ordered = quoted;

  const titleM = str.match(/(?:商品)?标题(?:填写|填|输入|为|是|[:：]){0,4}\s*['"‘’“”]([^'"‘’“”\n]{1,100})['"‘’“”]/);
  if (titleM) map.title = titleM[1];
  else if (quoted[0]) map.title = quoted[0];

  const nameM = str.match(/(?:商品)?名称(?:填写|填|输入|为|是|[:：]){0,4}\s*['"‘’“”]([^'"‘’“”\n]{1,100})['"‘’“”]/);
  if (nameM) map.name = nameM[1];

  const priceM = str.match(/(?:价格|价钱|售价|单价)(?:填写|填|输入|为|是|[:：]){0,4}\s*(\d+(?:\.\d+)?)/);
  if (priceM) map.price = priceM[1];

  const stockM = str.match(/(?:库存|存货|数量)(?:填写|填|输入|为|是|[:：]){0,4}\s*(\d+)/);
  if (stockM) map.stock = stockM[1];

  const addrM = str.match(/(?:发货地|发货地址|地址)(?:填写|填|输入|为|是|[:：]){0,4}\s*([\u4e00-\u9fff]{2,30})/);
  if (addrM) map.address = addrM[1].replace(/[，,。；;].*$/, '');

  const freightM = str.match(/(?:运费模板|运费)(?:选|选择|为|是|[:：]){0,4}\s*([\u4e00-\u9fffA-Za-z0-9_-]{2,30})/);
  if (freightM) map.freight = freightM[1].replace(/[，,。；;].*$/, '');
  if (!map.freight && /全国包邮/.test(str)) map.freight = '全国包邮';

  return map;
}

// Parse field values from goal string
// Extracts quoted values and key:value patterns
function parseGoalValues(goal) {
  const values = [];
  const str = String(goal || '');
  // Extract all quoted values (single/double/Chinese quotes)
  const re = /['"\u2018\u2019\u201c\u201d]([^'"\u2018\u2019\u201c\u201d\n]{1,80})['"\u2018\u2019\u201c\u201d]/g;
  let m;
  while ((m = re.exec(str)) !== null) values.push(m[1]);
  // Extract number values (price, stock)
  const nums = str.match(/\d+\.?\d*/g) || [];
  nums.forEach(n => { if (!values.includes(n)) values.push(n); });
  // Extract Chinese city/address patterns
  const addr = str.match(/[\u4e00-\u9fff]{2,}[\u5e02\u533a\u53bf\u7701][\u4e00-\u9fff]*/g) || [];
  addr.forEach(a => { if (!values.includes(a)) values.push(a); });
  return values;
}


function normalizeFieldText(text) {
  return String(text || '').replace(/^\[FIELD:\s*/i, '').replace(/\]$/, '').trim();
}

function looksLikePlaceholder(text) {
  const s = String(text || '').trim();
  if (!s) return false;
  return /请输入|请填写|请选择|请填|如[：:]|选填|placeholder/i.test(s) || /^0(?:\.00)?$/.test(s);
}

function inferGoalValueForCandidate(goal, candidate, currentText, fieldMap) {
  const cand = normalizeFieldText((candidate && candidate.text) || '');
  const sel = String((candidate && candidate.selector) || '').toLowerCase();
  const joined = (cand + ' ' + sel + ' ' + String(currentText || '')).toLowerCase();
  const map = fieldMap || parseGoalFieldMap(goal);
  if (/title|标题|商品标题/.test(joined)) return map.title || map.name || (map._ordered && map._ordered[0]) || '';
  if (/price|价格|价钱|#p\d|0\.00/.test(joined)) return map.price || '';
  if (/stock|库存|#s\d|数量/.test(joined)) return map.stock || '';
  if (/ship|address|发货地|地址|广东|广州/.test(joined)) return map.address || '';
  if (/freight|template|运费|包邮/.test(joined)) return map.freight || '';
  return '';
}

function sanitizeActionText(goal, candidate, text, fieldMap) {
  const raw = String(text || '');
  const trimmed = raw.trim();
  const candText = normalizeFieldText((candidate && candidate.text) || '');
  const replacement = inferGoalValueForCandidate(goal, candidate, raw, fieldMap);
  if (replacement && (looksLikePlaceholder(trimmed) || trimmed === candText || !trimmed)) {
    console.log('[chooseAction] replaced placeholder text with goal value: "' + replacement + '"');
    return raw.endsWith('\n') ? replacement + '\n' : replacement;
  }
  return raw;
}

function buildSystemPrompt() {
  return `You are a browser automation agent. You control a real Edge browser via CDP.
Each turn you receive the current page state and must return ONE JSON action.

Available actions:
{"action":"click","candidateId":"c5","reason":"..."}
{"action":"type","candidateId":"c3","text":"search query\\n","reason":"..."}
  - text ending with \\n will press Enter after typing
{"action":"scroll","direction":"down","reason":"..."}
{"action":"navigate","url":"https://...","reason":"..."}
{"action":"wait","ms":2000,"reason":"..."}
{"action":"done","summary":"what was accomplished"}
{"action":"fail","reason":"why the goal cannot be completed"}

Rules:
- Return ONLY valid JSON, no markdown, no explanation outside the JSON.
- Use candidateId from the candidates list (e.g. "c0", "c1").
- For search boxes: first click the input (to focus), then type with \\n to submit.
- If the page has not changed after an action, try a different approach.
- You can read information directly from pageText without clicking. If the goal asks for a title, URL, or text that is already visible in pageText, declare done immediately with that information in summary.
- Declare done only when the goal is clearly achieved on the current page.
- Declare fail only if the goal is impossible (login required, page not found, etc).`;
}

// ─── User Message ─────────────────────────────────────────────────────────────
function buildUserMessage(observed, goal, history) {
  const model = observed.model;
  const topCandidates = (model.candidates || []).slice(0, 40).map(c => {
    const isInput = c.role === 'input' || ['input','textarea','select'].includes(c.tag);
    return {
      id:   c.id,
      role: c.role,
      // For input fields: show as [FIELD: placeholder] so LLM knows to type the actual value
      text: isInput ? '[FIELD: ' + (c.text || c.tag) + ']' : (c.text || '').slice(0, 80),
      tag:  c.tag,
      sel:  c.selector,
      isInput,
    };
  });
  const recentHistory = history.slice(-5).map(h =>
    `step${h.index}: ${h.action} ${h.detail || ''} -> ${h.ok ? 'OK' : 'FAIL: ' + (h.error || '')}`
  );

  const content = JSON.stringify({
    goal,
    page: { url: model.url, title: model.title },
    pageText: (model.text || '').slice(0, 3000),
    candidates: topCandidates,
    scrollContainers: (model.scrollContainers || []).length,
    overlays: (model.overlays || []).length,
    recentHistory,
  }, null, 0);

  return { role: 'user', content: buildContent(content, observed.screenshot?.path) };
}

// ─── 执行动作（修复版）────────────────────────────────────────────────────────
async function executeAction(action, observed) {
  const model = observed.model;

  // click: 复用 task_runner.executeStep 获得重试升级
  if (action.action === 'click') {
    const candidate = model.candidates.find(c => c.id === action.candidateId);
    if (!candidate) return { ok: false, detail: `click ${action.candidateId}`, error: 'candidate not found' };
    const result = await executeStep(
      { type: 'click', candidate, targetId: action.candidateId },
      model,
      { waitMs: 1800, currentUrl: model.url }
    );
    return { ok: result.ok, detail: `click ${action.candidateId} via ${result.method}`, error: result.reason };
  }

  // type: focus + clipboard paste + CDP Enter（兼容 React/SPA，Enter 用 CDP 发送保证焦点）
  if (action.action === 'type') {
    const candidate = model.candidates.find(c => c.id === action.candidateId);
    const text = String(action.text || '');
    const pressEnter = text.endsWith('\n');
    const cleanText  = pressEnter ? text.slice(0, -1) : text;

    try {
      const session = await smartBrowser.connectCurrentPage();
      const conn = session.page.cdp;

      // 1. 聚焦目标元素（保持连接不关闭）
      if (candidate?.selector && candidate.selector !== candidate.tag) {
        const f = await cdp.focusElement(conn, candidate.selector);
        if (!f.ok && candidate.rect) {
          await conn.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: candidate.rect.cx, y: candidate.rect.cy, button: 'left', clickCount: 1 }, 5000);
          await sleep(80);
          await conn.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: candidate.rect.cx, y: candidate.rect.cy, button: 'left', clickCount: 1 }, 5000);
        }
      } else if (candidate?.rect) {
        await conn.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: candidate.rect.cx, y: candidate.rect.cy, button: 'left', clickCount: 1 }, 5000);
        await sleep(80);
        await conn.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: candidate.rect.cx, y: candidate.rect.cy, button: 'left', clickCount: 1 }, 5000);
      }
      await sleep(300);

      // 2. Ctrl+A clears the current value, then paste the replacement text.
      const core = require('./core.cjs');
      core.pressKey(['ctrl', 'a']);
      await sleep(150);
      core.pasteText(cleanText);
      await sleep(700);

      // 3. Enter 用 CDP 发送，确保焦点在浏览器内
      if (pressEnter) {
        await conn.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Return', code: 'Enter', windowsVirtualKeyCode: 13 }, 5000);
        await sleep(80);
        await conn.send('Input.dispatchKeyEvent', { type: 'keyUp',   key: 'Return', code: 'Enter', windowsVirtualKeyCode: 13 }, 5000);
        await sleep(2500); // 等待页面导航
      }

      conn.close();
      return { ok: true, detail: `type "${cleanText.slice(0,40)}"${pressEnter ? ' + Enter(CDP)' : ''}` };
    } catch (e) {
      return { ok: false, detail: 'type', error: e.message };
    }
  }

  // scroll
  if (action.action === 'scroll') {
    try {
      const deltaY = action.direction === 'up' ? -700 : 700;
      const result = await smartBrowser.scrollContainer('', { deltaY, waitMs: 1000 });
      return { ok: result.ok !== false, detail: `scroll ${action.direction || 'down'}` };
    } catch (e) {
      return { ok: false, detail: 'scroll', error: e.message };
    }
  }

  // navigate
  if (action.action === 'navigate') {
    try {
      const session = await smartBrowser.connectCurrentPage(action.url);
      await cdp.navigate(session.page.cdp, action.url, 2500);
      session.page.cdp.close();
      return { ok: true, detail: `navigate ${action.url}` };
    } catch (e) {
      return { ok: false, detail: 'navigate', error: e.message };
    }
  }

  // wait
  if (action.action === 'wait') {
    await sleep(Number(action.ms) || 2000);
    return { ok: true, detail: `wait ${action.ms}ms` };
  }

  if (action.action === 'done' || action.action === 'fail') {
    return { ok: true, detail: action.action, terminal: true };
  }

  return { ok: false, detail: 'unknown: ' + action.action, error: 'unknown action' };
}

// ─── 主循环 ───────────────────────────────────────────────────────────────────
async function runLLMAgent(goal, opts) {
  opts = opts || {};
  const cfg = getLLMConfig();

  // 启动前检查 LLM 配置
  if (!cfg.apiKey) {
    console.error('[LLM Agent] ERROR: LLM_API_KEY not set.');
    console.error('[LLM Agent] Set it with: set LLM_API_KEY=sk-...');
    console.error('[LLM Agent] Optionally: set LLM_BASE_URL=https://api.openai.com/v1');
    console.error('[LLM Agent] Optionally: set LLM_MODEL=gpt-4o-mini');
    return { ok: false, goal, error: 'LLM_API_KEY not configured' };
  }

  const maxSteps = Number(opts.maxSteps || 15);
  const runDir   = opts.runDir || path.join(RUNS_DIR, 'llm-agent-' + stamp());
  fs.mkdirSync(runDir, { recursive: true });

  console.log(`[LLM Agent] Goal: "${goal}"`);
  console.log(`[LLM Agent] Model: ${cfg.model} @ ${cfg.baseUrl}`);
  console.log(`[LLM Agent] Run dir: ${runDir}`);

  const systemMsg = { role: 'system', content: buildSystemPrompt() };
  const history   = [];
  let lastObserved = null;
  let finalAction  = null;
  let prevFingerprint = null;
  let stuckCount = 0;

  for (let step = 1; step <= maxSteps; step++) {
    console.log(`\n[Step ${step}/${maxSteps}] Observing...`);
    const stepDir = path.join(runDir, `step-${String(step).padStart(2,'0')}`);
    fs.mkdirSync(stepDir, { recursive: true });

    // 观察页面
    let observed;
    try {
      observed = await smartBrowser.observePage({
        url:    step === 1 ? opts.url : undefined,
        runDir: stepDir,
        maxText: 6000,
        waitMs:  opts.waitMs || 1200,
      });
      lastObserved = observed;
    } catch (e) {
      console.error(`[Step ${step}] Observe failed: ${e.message}`);
      history.push({ index: step, action: 'observe_fail', ok: false, error: e.message });
      await sleep(2000);
      continue;
    }

    const model = observed.model;
    console.log(`[Step ${step}] Page: "${model.title}" | ${model.url}`);
    console.log(`[Step ${step}] Candidates: ${model.candidates.length}`);

    // 人机交接检测
    const handoff = detectHumanHandoff(model);
    if (handoff.required) {
      console.log(`[Step ${step}] HUMAN HANDOFF: ${handoff.reason}`);
      fs.writeFileSync(path.join(runDir, 'handoff.json'), JSON.stringify({ step, reason: handoff.reason, url: model.url, screenshot: observed.screenshot }, null, 2), 'utf8');
      history.push({ index: step, action: 'handoff', ok: false, error: handoff.reason });
      break;
    }

    // 卡死检测
    const fp = pageFingerprint(model);
    if (prevFingerprint && !fingerprintChanged(prevFingerprint, fp)) {
      stuckCount++;
      console.log(`[Step ${step}] Page unchanged (stuck: ${stuckCount}/3)`);
      if (stuckCount >= 3) {
        console.log(`[Step ${step}] Stuck for 3 steps, stopping`);
        history.push({ index: step, action: 'stuck', ok: false, error: 'page did not change for 3 steps' });
        break;
      }
    } else {
      stuckCount = 0;
    }
    prevFingerprint = fp;

    // 调用 LLM
    const userMsg = buildUserMessage(observed, goal, history);
    console.log(`[Step ${step}] Calling LLM (${cfg.model})...`);
    let llmReply;
    try {
      llmReply = await callLLM([systemMsg, userMsg], { maxTokens: 512 });
    } catch (e) {
      console.error(`[Step ${step}] LLM error: ${e.message}`);
      history.push({ index: step, action: 'llm_fail', ok: false, error: e.message });
      break;
    }

    console.log(`[Step ${step}] LLM reply: ${llmReply.slice(0, 200)}`);

    const action = extractJSON(llmReply);
    if (!action?.action) {
      console.error(`[Step ${step}] Could not parse action from LLM reply`);
      history.push({ index: step, action: 'parse_fail', ok: false, raw: llmReply.slice(0, 200) });
      if (history.filter(h => h.action === 'parse_fail').length >= 3) break;
      continue;
    }

    // 写步骤记录（强制 utf8）
    fs.writeFileSync(
      path.join(stepDir, 'action.json'),
      JSON.stringify({ step, action, page: { url: model.url, title: model.title } }, null, 2),
      'utf8'
    );

    console.log(`[Step ${step}] Action: ${action.action} | ${action.reason || ''}`);

    if (action.action === 'done') {
      console.log(`\n[LLM Agent] Done: ${action.summary || action.reason}`);
      finalAction = action;
      history.push({ index: step, action: 'done', ok: true, detail: action.summary || action.reason });
      break;
    }
    if (action.action === 'fail') {
      console.log(`\n[LLM Agent] Failed: ${action.reason}`);
      finalAction = action;
      history.push({ index: step, action: 'fail', ok: false, error: action.reason });
      break;
    }

    // 执行动作
    let execResult;
    try {
      execResult = await executeAction(action, observed);
    } catch (e) {
      execResult = { ok: false, error: e.message };
    }

    console.log(`[Step ${step}] Execute: ${execResult.ok ? 'OK' : 'FAIL'} ${execResult.detail || ''} ${execResult.error || ''}`);
    history.push({
      index:  step,
      action: action.action,
      detail: execResult.detail || '',
      ok:     execResult.ok,
      error:  execResult.error,
      reason: action.reason,
    });

    await sleep(opts.stepDelay || 600);
  }

  const result = {
    ok:       finalAction?.action === 'done',
    goal,
    runDir,
    model:    cfg.model,
    steps:    history.length,
    history,
    final:    finalAction,
    lastPage: lastObserved ? { url: lastObserved.model.url, title: lastObserved.model.title } : null,
  };

  // 强制 utf8 写结果
  fs.writeFileSync(path.join(runDir, 'result.json'), JSON.stringify(result, null, 2), 'utf8');
  console.log(`\n[LLM Agent] Finished. Steps: ${history.length}, OK: ${result.ok}`);
  return result;
}

/**
 * checkGoalMet - 轻量 LLM 目标完成检查器
 * 供 task_runner 的 opts.checkGoalMet 回调使用
 * 只问 yes/no，不需要完整 agent 循环
 */
async function checkGoalMet(goal, model, steps) {
  const cfg = getLLMConfig();
  const prompt = JSON.stringify({
    goal,
    page: { url: model.url, title: model.title },
    pageText: (model.text || '').slice(0, 1200),
    inputValues: model.inputValues || '',
    stepsDone: steps.length,
    lastActions: steps.slice(-3).map(s => s.action + (s.candidate ? ' "' + (s.candidate.text || '') + '"' : '')),
  }, null, 0);

  const messages = [
    { role: 'system', content: 'You are a goal completion checker. Given a goal, current page state, and inputValues, return ONLY valid JSON: {"achieved": true/false, "reason": "one sentence"}. Be strict: if the goal includes form fields, prices, stock, addresses, categories, selections, or save/publish result, achieved=true requires those visible values/inputValues to match the requested goal, not merely a generic success message.' },
    { role: 'user', content: prompt },
  ];

  // 加入截图（model._screenshotPath 由 task_runner 注入）
  if (model._screenshotPath) {
    messages[messages.length - 1].content = buildContent(messages[messages.length - 1].content, model._screenshotPath);
  }
  const reply = await callLLM(messages, { maxTokens: 128, temperature: 0 });
  const result = extractJSON(reply);
  if (!result) return { achieved: false, reason: 'could not parse LLM response' };
  return result;
}

/**
 * chooseAction - LLM 动作决策器
 * 供 task_runner 的 opts.chooseAction 回调使用
 * 返回 task_runner 能直接执行的 decision 对象
 */
async function chooseAction(goal, model, steps, opts) {
  const topCandidates = (model.candidates || []).slice(0, 40).map(c => ({
    id: c.id, role: c.role, text: (c.text || '').slice(0, 80), tag: c.tag, sel: c.selector,
  }));
  const recentSteps = steps.slice(-4).map(s =>
    `step${s.step}: ${s.action} ${s.candidate ? '"' + (s.candidate.text || '') + '"' : ''} -> ${s.ok ? 'OK' : 'FAIL'}`
  );

  const goalValues = parseGoalValues(goal);
  const goalFieldMap = parseGoalFieldMap(goal);
  const messages = [
    { role: 'system', content: `You are a browser action planner. Given a goal and page state, return ONE JSON action.
Available actions:
{"type":"click","candidateId":"c5","reason":"..."}
{"type":"type","candidateId":"c3","text":"search query\\n","selector":"#id","reason":"..."}
{"type":"select","candidateId":"c8","text":"全国包邮","selector":"#freight","reason":"..."}
{"type":"scroll","direction":"down","reason":"..."}
{"type":"navigate","url":"https://...","reason":"..."}
{"type":"done","reason":"goal achieved"}
{"type":"stop","reason":"cannot proceed"}
Rules:
- Return ONLY valid JSON.
- For search: click the text INPUT field (role=input, tag=input), NOT voice/image search buttons.
- For type/select actions: the "text" field must be the ACTUAL VALUE from goalValues list, NOT the placeholder or field label shown in [FIELD: ...].
- goalValues contains the actual values to fill in order. Use them directly.
- Example: if goalValues=["2024新款T恤","59.9","100"] and you see [FIELD: 请输入商品标题], type "2024新款T恤".
- Candidates showing [FIELD: ...] are form input fields. The text in brackets is the placeholder/hint. You MUST type the actual value from the goal, NOT the placeholder text.
- Example: [FIELD: 请输入商品标题] means type the actual title like "2024新款男士T恤", not "请输入商品标题".
- After typing into a field, do NOT type into it again unless the goal requires a different value.
- text ending with \\n will press Enter after typing.
- If last 2+ steps clicked the same element with no page change, try a different approach.` },
    { role: 'user', content: JSON.stringify({
      goal,
      page: { url: model.url, title: model.title },
      pageText: (model.text || '').slice(0, 800),
      candidates: topCandidates,
      recentSteps,
    }, null, 0) },
  ];

  // 加入截图（model._screenshotPath 由 task_runner 注入）
  const screenshotPath = model._screenshotPath;
  if (screenshotPath) {
    messages[messages.length - 1].content = buildContent(messages[messages.length - 1].content, screenshotPath);
  }
  // Inject goal values into user message so LLM knows what to type
  if (goalValues.length > 0) {
    const lastMsg = messages[messages.length - 1];
    const content = typeof lastMsg.content === 'string' ? lastMsg.content : lastMsg.content[0].text;
    const parsed = JSON.parse(content);
    parsed.goalValues = goalValues;
    parsed.goalValuesHint = "These are the ACTUAL VALUES to fill in form fields (in order of appearance in goal): " + goalValues.join(", ");
    const newContent = JSON.stringify(parsed, null, 0);
    if (typeof lastMsg.content === 'string') {
      lastMsg.content = newContent;
    } else {
      lastMsg.content[0].text = newContent;
    }
  }
  const reply = await callLLM(messages, { maxTokens: 256, temperature: 0.1 });
  const action = extractJSON(reply);
  if (!action || !action.type) return null;

  if (action.type === 'done') return { type: 'observe', reason: 'LLM says done' };
  if (action.type === 'stop') return { type: 'observe', reason: action.reason };

  if (action.type === 'click') {
    const candidate = (model.candidates || []).find(c => c.id === action.candidateId);
    if (!candidate) return null;
    return { type: 'click', candidate, targetId: action.candidateId, reason: action.reason };
  }

  if (action.type === 'type') {
    const candidate = (model.candidates || []).find(c => c.id === action.candidateId);
    let typeText = sanitizeActionText(goal, candidate, action.text || '', goalFieldMap);
    return {
      type: 'type',
      text: typeText,
      selector: action.selector || (candidate && candidate.selector),
      candidate: candidate || null,
      reason: action.reason,
    };
  }

  if (action.type === 'select') {
    const candidate = (model.candidates || []).find(c => c.id === action.candidateId);
    if (!candidate) return null;
    return {
      type: 'select',
      text: sanitizeActionText(goal, candidate, action.text || '', goalFieldMap),
      selector: action.selector || candidate.selector,
      candidate,
      reason: action.reason,
    };
  }

  if (action.type === 'scroll') {
    const containers = model.scrollContainers || [];
    return {
      type: 'scroll',
      hint: action.direction === 'up' ? 'up' : 'down',
      containerId: containers[0]?.id,
      container: containers[0] || null,
      score: 10,
      reason: action.reason,
    };
  }

  if (action.type === 'navigate') {
    return { type: 'navigate', url: action.url, reason: action.reason };
  }

  return null;
}

module.exports = { runLLMAgent, callLLM, extractJSON, buildSystemPrompt, getLLMConfig, checkGoalMet, chooseAction };
