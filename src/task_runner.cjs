/**
 * task_runner.cjs - 统一任务执行层
 *
 * 解决现有所有执行路径"出错就停"的根本问题。
 *
 * 核心能力:
 *   1. 页面指纹变化检测 - 每步前后对比，判断动作是否真的生效
 *   2. 动作重试升级    - DOM点击 → 坐标点击 → 滚动后重试 → 上报
 *   3. 卡死检测        - 连续 N 步指纹不变 → 换策略或交接
 *   4. 人机交接检测    - 验证码/登录墙/权限弹窗 → 暂停等用户
 *   5. 检查点存档      - 每步成功后写 checkpoint，支持断点恢复
 */

'use strict';

const fs   = require('fs');
const path = require('path');
const crypto = require('crypto');
const cdp  = require('./edge_cdp.cjs');
const smartBrowser = require('./smart_browser.cjs');
const browserSafety = require('./browser_safety.cjs');

const ROOT     = path.join(__dirname, '..');
const RUNS_DIR = path.join(ROOT, 'runs');

// ─── 常量 ────────────────────────────────────────────────────────────────────

const STUCK_THRESHOLD   = 3;   // 连续几步指纹不变视为卡死
const MAX_RETRIES       = 3;   // 单步最大重试次数
const ACTION_WAIT_MS    = 1200;
const SCROLL_DELTA      = 700;

const HUMAN_HANDOFF_PATTERNS = [
  /captcha/i,
  /verify.*human/i,
  /prove.*not.*a.*robot/i,
  /i.*am.*not.*a.*robot/i,
  /滑动验证/i, /拖动滑块/i, /验证码/i,
  /please.*log.*in/i, /sign.*in.*continue/i, /登录后/i, /请登录/i,
  /access.*denied/i, /unusual.*traffic/i,
  /permission.*required/i, /allow.*access/i, /授权/i,
];

const TERMINAL_ERROR_PATTERNS = [
  /net::ERR_/i, /ERR_CONNECTION/i, /ERR_NAME_NOT_RESOLVED/i,
  /This site can.*t be reached/i,
];

// ─── 工具函数 ─────────────────────────────────────────────────────────────────

function stamp() {
  const d = new Date(), p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth()+1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

function hashText(text) {
  return crypto.createHash('md5').update(String(text || '').slice(0, 2000)).digest('hex').slice(0, 12);
}

/**
 * 页面指纹 - 用于检测动作是否真的改变了页面状态
 */
function pageFingerprint(model) {
  return {
    url:         model.url || '',
    titleHash:   hashText(model.title),
    textHash:    hashText((model.text || '').slice(0, 1500)),
    inputHash:   hashText(model.inputValues || ''),
    candidates:  (model.candidates || []).length,
    overlays:    (model.overlays   || []).length,
    scrollers:   (model.scrollContainers || []).length,
  };
}

function fingerprintChanged(a, b) {
  if (!a || !b) return true;
  return a.url !== b.url
    || a.titleHash  !== b.titleHash
    || a.textHash   !== b.textHash
    || a.inputHash  !== b.inputHash
    || a.candidates !== b.candidates
    || a.overlays   !== b.overlays;
}

/**
 * 检测是否需要人机交接
 */
function detectHumanHandoff(model) {
  const text = String(model.text || '') + String(model.title || '');
  const matched = HUMAN_HANDOFF_PATTERNS.find(p => p.test(text));
  if (matched) return { required: true, reason: `human handoff pattern: ${matched}`, text: text.slice(0, 300) };

  // 检测登录态丢失（URL 跳到登录页）
  const url = String(model.url || '');
  if (/login|signin|auth|passport|sso/i.test(url) && !/localhost|127\.0\.0\.1/i.test(url)) {
    return { required: true, reason: `redirected to login page: ${url}` };
  }

  return { required: false };
}

/**
 * 检测是否是终止性网络错误
 */
function detectTerminalError(model) {
  const text = String(model.text || '') + String(model.title || '');
  const matched = TERMINAL_ERROR_PATTERNS.find(p => p.test(text));
  if (matched) return { terminal: true, reason: `network error: ${matched}` };
  return { terminal: false };
}

// ─── 单步动作执行（带重试升级） ───────────────────────────────────────────────

/**
 * 执行一次点击，按升级顺序重试：
 *   1. DOM click（通过 selector）
 *   2. CDP 坐标点击（candidate center）
 *   3. 滚动后再试坐标点击
 */
async function executeClickWithRetry(candidate, beforeModel, opts) {
  opts = opts || {};
  const errors = [];

  // 策略 1: DOM click
  try {
    const session = await smartBrowser.connectCurrentPage({ matchUrl: opts.currentUrl });
    if (candidate.selector && candidate.selector !== candidate.tag) {
      const clicked = await cdp.evalJs(session.page.cdp,
        `(()=>{const el=document.querySelector(${JSON.stringify(candidate.selector)});if(!el)return false;el.click();return true;})()`
      );
      session.page.cdp.close();
      if (clicked) {
        await sleep(opts.waitMs || ACTION_WAIT_MS);
        return { ok: true, method: 'dom', candidate };
      }
    } else {
      session.page.cdp.close();
    }
  } catch (e) { errors.push(`dom: ${e.message}`); }

  // 策略 2: CDP 坐标点击
  if (candidate.rect && candidate.rect.cx != null) {
    try {
      const result = await smartBrowser.clickCandidate(candidate.id, { waitMs: opts.waitMs || ACTION_WAIT_MS });
      if (result.ok) return { ok: true, method: 'coordinate', candidate, changed: result.changed };
      errors.push(`coordinate: ${result.reason || 'no change'}`);
    } catch (e) { errors.push(`coordinate: ${e.message}`); }
  }

  // 策略 3: 滚动后再试坐标点击
  try {
    await smartBrowser.scrollContainer('', { deltaY: SCROLL_DELTA });
    await sleep(600);
    const result = await smartBrowser.clickCandidate(candidate.id, { waitMs: opts.waitMs || ACTION_WAIT_MS });
    if (result.ok) return { ok: true, method: 'scroll+coordinate', candidate, changed: result.changed };
    errors.push(`scroll+coordinate: ${result.reason || 'no change'}`);
  } catch (e) { errors.push(`scroll+coordinate: ${e.message}`); }

  return { ok: false, method: 'all_failed', errors, candidate };
}

/**
 * 执行单步动作，返回标准化结果
 */
async function executeStep(decision, model, opts) {
  opts = opts || {};

  if (decision.type === 'click') {
    const candidate = decision.candidate;
    if (!candidate) return { ok: false, reason: 'no candidate in decision' };

    // 安全检查
    const risk = browserSafety.classifyBrowserAction({ type: 'click', target: candidate.selector || candidate.text || '' });
    if (risk.level === 'high' && !opts.confirmed) {
      return { ok: false, reason: `blocked: ${risk.reason}`, blocked: true, risk };
    }

    const result = await executeClickWithRetry(candidate, model, opts);
    return { ...result, actionType: 'click' };
  }

  if (decision.type === 'scroll') {
    try {
      const result = await smartBrowser.scrollContainer(decision.hint || '', {
        containerId: decision.containerId,
        deltaY: opts.scrollDelta || SCROLL_DELTA,
        waitMs: opts.waitMs || 1000,
      });
      return { ok: result.ok !== false, actionType: 'scroll', result };
    } catch (e) {
      return { ok: false, actionType: 'scroll', reason: e.message };
    }
  }

  if (decision.type === 'navigate') {
    try {
      const session = await smartBrowser.connectCurrentPage(decision.url);
      await cdp.navigate(session.page.cdp, decision.url, 2000);
      session.page.cdp.close();
      return { ok: true, actionType: 'navigate', url: decision.url };
    } catch (e) {
      return { ok: false, actionType: 'navigate', reason: e.message };
    }
  }


  if (decision.type === 'select') {
    const selector = decision.selector || decision.candidate?.selector;
    const valueText = String(decision.text || '').trim();
    if (!selector) return { ok: false, actionType: 'select', reason: 'no selector' };
    try {
      const session = await smartBrowser.connectCurrentPage({ matchUrl: opts.currentUrl });
      const expression = '(function(){' +
        'var el=document.querySelector(' + JSON.stringify(selector) + ');' +
        'var wanted=' + JSON.stringify(valueText) + ';' +
        'if(!el)return{ok:false,reason:"not found"};' +
        'if(el.tagName.toLowerCase()!=="select")return{ok:false,reason:"not select"};' +
        'var options=Array.from(el.options);' +
        'var opt=options.find(function(o){var t=o.textContent.trim();return t===wanted||o.value===wanted||t.indexOf(wanted)>=0;});' +
        'if(!opt)return{ok:false,reason:"option not found: "+wanted,options:options.map(function(o){return o.textContent.trim();})};' +
        'el.value=opt.value;' +
        'el.dispatchEvent(new Event("input",{bubbles:true}));' +
        'el.dispatchEvent(new Event("change",{bubbles:true}));' +
        'return{ok:true,value:el.value,text:opt.textContent.trim()};' +
      '})()';
      const result = await cdp.evalJs(session.page.cdp, expression);
      session.page.cdp.close();
      await sleep(opts.waitMs || ACTION_WAIT_MS);
      return { ok: !!result?.ok, actionType: 'select', text: valueText, reason: result?.reason, result };
    } catch (e) {
      return { ok: false, actionType: 'select', reason: e.message };
    }
  }

  if (decision.type === 'type') {
    // focus + Ctrl+A clear + clipboard paste + CDP Enter (same as llm_agent)
    const text = String(decision.text || '');
    const pressEnter = text.endsWith('\n');
    const cleanText  = pressEnter ? text.slice(0, -1) : text;
    try {
      const session = await smartBrowser.connectCurrentPage({ matchUrl: opts.currentUrl });
      const conn = session.page.cdp;
      const selector = decision.selector || decision.candidate?.selector;
      // 1. focus
      if (selector && selector !== decision.candidate?.tag) {
        const f = await cdp.focusElement(conn, selector);
        if (!f.ok && decision.candidate?.rect) {
          await conn.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: decision.candidate.rect.cx, y: decision.candidate.rect.cy, button: 'left', clickCount: 1 }, 5000);
          await sleep(80);
          await conn.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: decision.candidate.rect.cx, y: decision.candidate.rect.cy, button: 'left', clickCount: 1 }, 5000);
        }
      } else if (decision.candidate?.rect) {
        await conn.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: decision.candidate.rect.cx, y: decision.candidate.rect.cy, button: 'left', clickCount: 1 }, 5000);
        await sleep(80);
        await conn.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: decision.candidate.rect.cx, y: decision.candidate.rect.cy, button: 'left', clickCount: 1 }, 5000);
      }
      await sleep(300);
      // 2. Ctrl+A clear + paste
      const core = require('./core.cjs');
      core.pressKey(['ctrl', 'a']);
      await sleep(150);
      core.pasteText(cleanText);
      await sleep(700);
      // 3. CDP Enter (keeps browser focus)
      if (pressEnter) {
        await conn.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Return', code: 'Enter', windowsVirtualKeyCode: 13 }, 5000);
        await sleep(80);
        await conn.send('Input.dispatchKeyEvent', { type: 'keyUp',   key: 'Return', code: 'Enter', windowsVirtualKeyCode: 13 }, 5000);
        await sleep(2500);
      }
      conn.close();
      return { ok: true, actionType: 'type', text: cleanText, pressEnter };
    } catch (e) {
      return { ok: false, actionType: 'type', reason: e.message };
    }
  }

  return { ok: false, reason: `unknown decision type: ${decision.type}` };
}

// ─── 检查点 ───────────────────────────────────────────────────────────────────

function writeCheckpoint(runDir, state) {
  const cpPath = path.join(runDir, 'checkpoint.json');
  fs.writeFileSync(cpPath, JSON.stringify({ ...state, savedAt: new Date().toISOString() }, null, 2), 'utf8');
}

function readCheckpoint(runDir) {
  const cpPath = path.join(runDir, 'checkpoint.json');
  if (!fs.existsSync(cpPath)) return null;
  try { return JSON.parse(fs.readFileSync(cpPath, 'utf8')); } catch { return null; }
}

// ─── 主执行循环 ───────────────────────────────────────────────────────────────

/**
 * runTask - 统一任务执行入口
 *
 * @param {string} goal        - 任务目标描述
 * @param {object} opts
 *   opts.url          {string}  - 起始 URL
 *   opts.maxSteps     {number}  - 最大步数（默认 20）
 *   opts.confirmed    {boolean} - 是否允许高风险动作
 *   opts.runDir       {string}  - 指定运行目录（用于断点恢复）
 *   opts.resume       {boolean} - 是否从 checkpoint 恢复
 *   opts.onHandoff    {function}- 人机交接回调 async (state) => 'continue'|'abort'
 *   opts.onStep       {function}- 每步完成回调 (stepResult) => void
 *
 * @returns {object} 任务结果
 */
async function runTask(goal, opts) {
  opts = opts || {};
  const maxSteps  = Number(opts.maxSteps || 20);
  const runDir    = opts.runDir || path.join(RUNS_DIR, `task-${stamp()}`);
  fs.mkdirSync(runDir, { recursive: true });

  console.log(`[TaskRunner] Goal: "${goal}"`);
  console.log(`[TaskRunner] Run dir: ${runDir}`);

  // 断点恢复
  let startStep = 0;
  let steps = [];
  if (opts.resume) {
    const cp = readCheckpoint(runDir);
    if (cp) {
      startStep = cp.nextStep || 0;
      steps = cp.steps || [];
      console.log(`[TaskRunner] Resuming from step ${startStep} (${steps.length} steps already done)`);
    }
  }

  let prevFingerprint = null;
  let stuckCount = 0;
  let url = opts.url;

  for (let i = startStep; i < maxSteps; i++) {
    const stepDir = path.join(runDir, `step-${String(i+1).padStart(2,'0')}`);
    fs.mkdirSync(stepDir, { recursive: true });

    console.log(`\n[Step ${i+1}/${maxSteps}] Observing...`);

    // ── 观察页面 ──────────────────────────────────────────────────────────────
    let observed;
    try {
      observed = await smartBrowser.observePage({
        url: i === startStep ? url : undefined,
        matchUrl: i > startStep ? (opts._workingUrl || undefined) : undefined,
        runDir: stepDir,
        maxText: 8000,
        waitMs: 1200,
      });
      url = undefined; // 后续步骤不强制导航
    } catch (e) {
      const stepResult = { step: i+1, ok: false, action: 'observe_fail', reason: e.message };
      steps.push(stepResult);
      writeCheckpoint(runDir, { nextStep: i+1, steps, goal });
      console.error(`[Step ${i+1}] Observe failed: ${e.message}`);
      // 观察失败重试一次
      await sleep(2000);
      try {
        observed = await smartBrowser.observePage({ matchUrl: opts._workingUrl, runDir: stepDir, maxText: 8000, waitMs: 2000 });
      } catch (e2) {
        console.error(`[Step ${i+1}] Observe retry also failed: ${e2.message}`);
        break;
      }
    }

    const model = observed.model;
    const fingerprint = pageFingerprint(model);
    console.log(`[Step ${i+1}] Page: "${model.title}" | ${model.url}`);
    console.log(`[Step ${i+1}] Candidates: ${model.candidates.length}, Overlays: ${model.overlays.length}`);

    // ── 人机交接检测 ──────────────────────────────────────────────────────────
    const handoff = detectHumanHandoff(model);
    if (handoff.required) {
      console.log(`[Step ${i+1}] HUMAN HANDOFF REQUIRED: ${handoff.reason}`);
      const handoffState = {
        step: i+1, goal, runDir, reason: handoff.reason,
        url: model.url, title: model.title,
        screenshot: observed.screenshot,
        timestamp: new Date().toISOString(),
      };
      fs.writeFileSync(path.join(runDir, 'handoff.json'), JSON.stringify(handoffState, null, 2), 'utf8');
      writeCheckpoint(runDir, { nextStep: i+1, steps, goal, handoff: handoffState });

      if (typeof opts.onHandoff === 'function') {
        const decision = await opts.onHandoff(handoffState);
        if (decision === 'abort') {
          steps.push({ step: i+1, ok: false, action: 'handoff_abort', reason: handoff.reason });
          break;
        }
        // 'continue' - 用户处理完了，继续
        console.log(`[Step ${i+1}] Handoff resolved, continuing...`);
        stuckCount = 0;
        prevFingerprint = null;
        continue;
      }

      // 没有回调时直接停止，等用户手动恢复
      steps.push({ step: i+1, ok: false, action: 'handoff_pause', reason: handoff.reason });
      return buildResult({ ok: false, goal, runDir, steps, status: 'handoff_required', handoff: handoffState });
    }

    // ── 终止性错误检测 ────────────────────────────────────────────────────────
    const termErr = detectTerminalError(model);
    if (termErr.terminal) {
      console.log(`[Step ${i+1}] Terminal error: ${termErr.reason}`);
      steps.push({ step: i+1, ok: false, action: 'terminal_error', reason: termErr.reason });
      break;
    }

    // ── 卡死检测 ──────────────────────────────────────────────────────────────
    if (prevFingerprint && !fingerprintChanged(prevFingerprint, fingerprint)) {
      stuckCount++;
      console.log(`[Step ${i+1}] Page unchanged (stuck count: ${stuckCount}/${STUCK_THRESHOLD})`);
      if (stuckCount >= STUCK_THRESHOLD) {
        console.log(`[Step ${i+1}] STUCK: page did not change for ${STUCK_THRESHOLD} steps`);
        // 尝试滚动解卡
        try {
          await smartBrowser.scrollContainer('', { deltaY: SCROLL_DELTA * 2 });
          await sleep(1000);
          const afterScroll = await smartBrowser.observePage({ runDir: stepDir, maxText: 4000, waitMs: 800 });
          if (fingerprintChanged(fingerprint, pageFingerprint(afterScroll.model))) {
            console.log(`[Step ${i+1}] Scroll unstuck the page`);
            stuckCount = 0;
            prevFingerprint = pageFingerprint(afterScroll.model);
            steps.push({ step: i+1, ok: true, action: 'unstuck_scroll' });
            writeCheckpoint(runDir, { nextStep: i+2, steps, goal });
            continue;
          }
        } catch {}
        steps.push({ step: i+1, ok: false, action: 'stuck', reason: `page unchanged for ${STUCK_THRESHOLD} steps` });
        break;
      }
    } else {
      stuckCount = 0;
    }
    prevFingerprint = fingerprint;

    // ── 目标完成检测 ──────────────────────────────────────────────────────────
    // 至少执行过一次有效动作才允许判断完成（防止首页误判）
    const hasEffectiveAction = steps.some(s => s.ok && s.action !== 'observe_only');
    if (hasEffectiveAction) {
      let goalMet = false;
      if (typeof opts.checkGoalMet === 'function') {
        // LLM 判断（由调用方注入，避免循环依赖）
        try {
          const llmCheck = await opts.checkGoalMet(goal, model, steps);
          goalMet = llmCheck && llmCheck.achieved === true;
          if (goalMet) {
            console.log(`[Step ${i+1}] LLM: goal achieved — ${llmCheck.reason || ''}`);
          }
        } catch (e) {
          console.log(`[Step ${i+1}] LLM goal check failed (${e.message}), using keyword fallback`);
          // 降级到关键词匹配
          const goalHints = smartBrowser.rankForGoal(model, goal).hints;
          const pageText  = model.text || '';
          goalMet = goalHints.length > 0
            && goalHints.some(h => h && pageText.toLowerCase().includes(String(h).toLowerCase()));
        }
      } else {
        // 没有 LLM 检查器时：关键词匹配 + 至少一次有效动作
        const goalHints = smartBrowser.rankForGoal(model, goal).hints;
        const pageText  = model.text || '';
        goalMet = goalHints.length > 0
          && goalHints.some(h => h && pageText.toLowerCase().includes(String(h).toLowerCase()));
      }

      if (goalMet) {
        steps.push({ step: i+1, ok: true, action: 'goal_met', url: model.url, title: model.title });
        writeCheckpoint(runDir, { nextStep: i+2, steps, goal, done: true });
        break;
      }
    }

    // ── 决策下一步动作 ────────────────────────────────────────────────────────
    // 把截图路径挂到 model，供 LLM 多模态使用
    model._screenshotPath = (observed.screenshot && observed.screenshot.path) || null;

    // LLM action decision (injected via opts.chooseAction)
    let decision = null;
    if (typeof opts.chooseAction === 'function') {
      try {
        const llmDecision = await opts.chooseAction(goal, model, steps, opts);
        if (llmDecision && llmDecision.type) {
          decision = llmDecision;
          console.log(`[Step ${i+1}] LLM decision: ${decision.type}${decision.candidate ? ' "' + (decision.candidate.text || '').slice(0,50) + '"' : ''}`);
        }
      } catch (e) {
        console.log(`[Step ${i+1}] LLM chooseAction failed (${e.message}), using heuristic`);
      }
    }
    if (!decision) {
      decision = smartBrowser.chooseNextAction(model, goal, steps, opts);
    }
    console.log(`[Step ${i+1}] Decision: ${decision.type}${decision.candidate ? ` → "${decision.candidate.text?.slice(0,60)}"` : ''}`);

    if (decision.type === 'blocked') {
      console.log(`[Step ${i+1}] Blocked by safety: ${decision.reason}`);
      steps.push({ step: i+1, ok: false, action: 'blocked', reason: decision.reason });
      break;
    }

    if (decision.type === 'observe') {
      // 没有可信动作，再观察一次（最多允许 2 次连续 observe）
      const recentObserves = steps.slice(-2).filter(s => s.action === 'observe_only').length;
      if (recentObserves >= 2) {
        console.log(`[Step ${i+1}] No confident action after 2 observe-only steps, stopping`);
        steps.push({ step: i+1, ok: false, action: 'no_action', reason: decision.reason });
        break;
      }
      steps.push({ step: i+1, ok: true, action: 'observe_only', reason: decision.reason });
      writeCheckpoint(runDir, { nextStep: i+2, steps, goal });
      if (typeof opts.onStep === 'function') opts.onStep(steps[steps.length-1]);
      continue;
    }

    // ── 执行动作（带重试） ────────────────────────────────────────────────────
    let execResult;
    let retries = 0;
    while (retries < MAX_RETRIES) {
      const stepWaitMs = decision.type === 'click' ? 2000 : 1200;
      execResult = await executeStep(decision, model, { ...opts, currentUrl: model.url, waitMs: stepWaitMs });
      if (execResult.ok) break;
      retries++;
      if (execResult.blocked) break; // 安全阻断不重试
      console.log(`[Step ${i+1}] Retry ${retries}/${MAX_RETRIES}: ${execResult.reason || execResult.errors?.join(', ')}`);
      await sleep(800 * retries);
    }

    const stepResult = {
      step:     i+1,
      ok:       execResult.ok,
      action:   execResult.actionType || decision.type,
      method:   execResult.method,
      retries,
      reason:   execResult.ok ? undefined : (execResult.reason || execResult.errors?.join('; ')),
      url:      model.url,
      title:    model.title,
      candidate: decision.candidate ? { id: decision.candidate.id, text: decision.candidate.text?.slice(0,80) } : undefined,
    };
    steps.push(stepResult);
    writeCheckpoint(runDir, { nextStep: i+2, steps, goal });
    if (typeof opts.onStep === 'function') opts.onStep(stepResult);

    // ????????
    if (execResult.ok && decision._field) {
      decision._field._done = true;
    }

    if (!execResult.ok && execResult.blocked) {
      console.log(`[Step ${i+1}] Safety block, stopping`);
      break;
    }

    console.log(`[Step ${i+1}] ${execResult.ok ? 'OK' : 'FAIL'} via ${execResult.method || '?'} (retries: ${retries})`);
  }

  // ── 最终截图 ──────────────────────────────────────────────────────────────
  let finalScreenshot = null;
  try {
    const finalObs = await smartBrowser.observePage({ matchUrl: opts._workingUrl, runDir: path.join(runDir, 'final'), maxText: 2000, waitMs: 500 });
    finalScreenshot = finalObs.screenshot;
  } catch {}

  const succeeded = steps.length > 0 && steps[steps.length-1].action === 'goal_met';
  return buildResult({ ok: succeeded, goal, runDir, steps, status: succeeded ? 'done' : 'stopped', finalScreenshot });
}

function buildResult(fields) {
  const result = {
    ok:              fields.ok,
    status:          fields.status || (fields.ok ? 'done' : 'stopped'),
    goal:            fields.goal,
    runDir:          fields.runDir,
    totalSteps:      (fields.steps || []).length,
    successSteps:    (fields.steps || []).filter(s => s.ok).length,
    steps:           fields.steps || [],
    finalScreenshot: fields.finalScreenshot || null,
    handoff:         fields.handoff || null,
    completedAt:     new Date().toISOString(),
  };
  const resultPath = path.join(fields.runDir, 'result.json');
  fs.writeFileSync(resultPath, JSON.stringify(result, null, 2), 'utf8');
  console.log(`\n[TaskRunner] ${result.status.toUpperCase()} — ${result.successSteps}/${result.totalSteps} steps OK`);
  console.log(`[TaskRunner] Run dir: ${result.runDir}`);
  return result;
}

module.exports = { runTask, executeStep, pageFingerprint, fingerprintChanged, detectHumanHandoff, detectTerminalError, readCheckpoint, writeCheckpoint };
