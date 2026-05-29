/**
 * smart_app.cjs — 智能 APP 操控层
 *
 * 对标 smart_browser.cjs，但底层走 UIA + 硬件输入。
 * 流程: observeApp → rankForGoal → recommendAppActions → execute → verify → loop
 */
const path = require('path');
const core = require('./core.cjs');

const RUNS_DIR = path.join(__dirname, '..', 'runs');

function stamp() {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

/**
 * 智能观察 — 截图 + UIA 树 + 候选元素列表 + profile 匹配
 */
async function observeApp(opts = {}) {
  const runDir = opts.runDir || path.join(RUNS_DIR, `smart-observe-${stamp()}`);
  require('fs').mkdirSync(runDir, { recursive: true });

  // 截图
  const capPath = path.join(runDir, 'target.png');
  let screenshot;
  try {
    screenshot = core.screenshot.capture('observe');
  } catch (e) {
    screenshot = { ok: false, error: e.message };
  }

  // 前景窗口信息
  let foregroundWindow = { ok: false };
  try {
    foregroundWindow = core.getForegroundWindow();
  } catch (e) { /* ignore */ }

  // UIA 树
  let uia = { ok: false, elements: [], diagnostics: {} };
  try {
    uia = core.dumpUia();
  } catch (e) {
    uia = { ok: false, error: e.message, elements: [] };
  }

  // Profile 匹配
  let profileMatch = null;
  try {
    profileMatch = core.matchProfile({ uia, foregroundWindow });
  } catch (e) { /* ignore */ }

  // 构建候选元素列表（模仿 smart_browser 的 candidates）
  const candidates = [];
  if (uia.ok && uia.elements) {
    uia.elements.forEach((el, i) => {
      if (!el.rect) return;
      const id = `u${i}`;
      candidates.push({
        id,
        type: 'uia',
        role: el.type || 'unknown',
        name: el.name || '',
        text: el.name || '',
        rect: el.rect,
        isEnabled: el.isEnabled !== false,
        selector: el.id || id
      });
    });
  }

  // 写入观察结果 JSON
  const result = {
    ok: true,
    runDir,
    timestamp: stamp(),
    foregroundWindow,
    profileMatch,
    uia: { ok: uia.ok, elementsCount: (uia.elements || []).length, diagnostics: uia.diagnostics || {} },
    screenshot,
    candidates,
    windowTitle: foregroundWindow.title || '',
    processName: foregroundWindow.processName || ''
  };

  require('fs').writeFileSync(path.join(runDir, 'result.json'), JSON.stringify(result, null, 2));
  return result;
}

// ─── 意图推断（与 smart_browser 对称） ─────────────────────

function tokenizeGoal(goal) {
  if (!goal) return [];
  const tokens = goal.toLowerCase()
    .replace(/[,.!?;:()'"“”‘’\[\]{}【】/\\]/g, ' ')
    .split(/\s+/)
    .filter(t => t.length > 0);
  return [...new Set(tokens)];
}

function textMatchesAny(text, hints) {
  if (!text || !hints) return false;
  const t = String(text).toLowerCase();
  for (const h of hints) {
    if (t.includes(h)) return true;
  }
  return false;
}

function isTinyRect(rect) {
  if (!rect) return true;
  const w = rect.w || (rect.right - rect.left) || 0;
  const h = rect.h || (rect.bottom - rect.top) || 0;
  return w < 10 && h < 10;
}

function goalHasAny(goal, words) {
  if (!goal) return false;
  const g = goal.toLowerCase();
  return words.some(w => g.includes(w));
}

/**
 * 根据 goal 推断哪些 UI 特征最相关
 */
function inferGoalHints(goal) {
  const hints = { nameHints: [], typeHints: [], goalTokens: tokenizeGoal(goal) };
  const g = (goal || '').toLowerCase();
  const add = value => { if (value && !hints.nameHints.includes(value)) hints.nameHints.push(value); };

  // 通用交互动词
  if (goalHasAny(goal, ['输入', '填写', '写', '打字', 'type', 'input', '填写'])) {
    add('输入');
  }
  if (goalHasAny(goal, ['搜索', '查找', '找', 'search', 'find', 'query'])) {
    add('搜索');
  }
  if (goalHasAny(goal, ['发送', '发', '提交', 'send', 'submit', 'post', 'publish'])) {
    add('发送');
    hints.typeHints.push('按钮', 'Button', 'button');
  }
  if (goalHasAny(goal, ['点击', '点', '按', 'click', 'tap', 'press'])) {
    hints.typeHints.push('按钮', 'Button', 'button', '链接', 'link');
  }
  if (goalHasAny(goal, ['关闭', '退出', 'close', 'exit', 'quit'])) {
    add('关闭');
  }

  return hints;
}

/**
 * 对 UIA 候选元素按 goal 相关性打分
 */
function scoreAppCandidate(candidate, goal) {
  if (!candidate) return 0;
  const hints = inferGoalHints(goal);
  let score = 0;

  if (isTinyRect(candidate.rect)) return 0;

  const name = (candidate.name || '').toLowerCase();
  const text = (candidate.text || '').toLowerCase();
  const role = (candidate.role || '').toLowerCase();

  // 名称匹配
  for (const h of hints.nameHints) {
    const hl = h.toLowerCase();
    if (name.includes(hl) || text.includes(hl)) score += 30;
    if (role.includes(hl)) score += 15;
  }

  // 类型匹配
  for (const th of hints.typeHints) {
    if (role.includes(th.toLowerCase())) score += 10;
  }

  // goal token 匹配
  for (const t of hints.goalTokens) {
    if (name.includes(t) || text.includes(t)) score += 20;
    if (role.includes(t)) score += 8;
  }

  // 更大的元素加权（更显眼）
  if (candidate.rect) {
    const area = (candidate.rect.w || 0) * (candidate.rect.h || 0);
    if (area > 5000) score += 5;
    if (area > 20000) score += 3;
  }

  return score;
}

/**
 * 对候选元素按 goal 排序
 */
function rankForGoal(observation, goal) {
  const candidates = observation.candidates || [];
  const scored = candidates.map(c => ({
    ...c,
    score: scoreAppCandidate(c, goal)
  }));
  scored.sort((a, b) => b.score - a.score);
  return scored;
}

/**
 * 推荐下一步动作
 */
function recommendAppActions(observation, goal, opts = {}) {
  const ranked = rankForGoal(observation, goal);
  const top = ranked.slice(0, opts.maxRecommendations || 5);
  const actions = [];

  for (const c of top) {
    if (c.score < (opts.minScore || 5)) continue;
    const rect = c.rect;
    const cx = rect.x + (rect.w || 0) / 2;
    const cy = rect.y + (rect.h || 0) / 2;

    actions.push({
      type: 'click',
      candidateId: c.id,
      name: c.name,
      text: c.text,
      score: c.score,
      x: Math.round(cx),
      y: Math.round(cy),
      selector: c.selector
    });
  }

  return { actions, ranked };
}

/**
 * 通过文本点击 — 在 UIA 树中按文本匹配后点击
 */
async function clickAppText(text, opts = {}) {
  const observation = await observeApp(opts);
  const candidates = observation.candidates || [];
  const match = candidates.find(c => {
    const n = (c.name || '').toLowerCase();
    const t = (c.text || '').toLowerCase();
    return n.includes(text.toLowerCase()) || t.includes(text.toLowerCase());
  });

  if (!match) {
    return { ok: false, error: `No element found with text: ${text}`, observation };
  }

  const rect = match.rect;
  const cx = Math.round(rect.x + (rect.w || 0) / 2);
  const cy = Math.round(rect.y + (rect.h || 0) / 2);

  try {
    core.clickXY(cx, cy);
    return { ok: true, candidateId: match.id, name: match.name, x: cx, y: cy, observation };
  } catch (e) {
    return { ok: false, error: e.message, observation };
  }
}

/**
 * 通过候选 ID 点击
 */
async function clickAppCandidate(candidateId, opts = {}) {
  const observation = await observeApp(opts);
  const match = observation.candidates.find(c => c.id === candidateId);

  if (!match) {
    return { ok: false, error: `Candidate not found: ${candidateId}`, observation };
  }

  const rect = match.rect;
  const cx = Math.round(rect.x + (rect.w || 0) / 2);
  const cy = Math.round(rect.y + (rect.h || 0) / 2);

  try {
    core.clickXY(cx, cy);
    return { ok: true, candidateId, name: match.name, x: cx, y: cy, observation };
  } catch (e) {
    return { ok: false, error: e.message, observation };
  }
}

/**
 * 输入文本（聚焦 + 粘贴）
 */
async function typeAppText(text, opts = {}) {
  try {
    await sleep(200);
    core.pasteText(text);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

/**
 * 聚焦窗口
 */
async function focusAppWindow(name, opts = {}) {
  try {
    core.focusWindow(name);
    await sleep(300);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

/**
 * 智能循环：观察 → 推荐 → 选择 → 执行 → 验证
 * 返回动作历史
 */
async function runAppTask(goal, opts = {}) {
  const maxSteps = opts.maxSteps || 10;
  const runDir = opts.runDir || path.join(RUNS_DIR, `app-task-${stamp()}`);
  require('fs').mkdirSync(runDir, { recursive: true });

  const history = [];
  let doneActions = [];
  let lastObservation = null;

  for (let step = 0; step < maxSteps; step++) {
    // 1. 观察
    const observation = await observeApp({ ...opts, runDir: path.join(runDir, `step-${step}`) });
    lastObservation = observation;

    // 2. 推荐
    const { actions } = recommendAppActions(observation, goal, opts);

    // 3. 选择最高分动作
    let chosen = null;
    let skip = false;

    // 跳过已做过的候选
    for (const a of actions) {
      if (!doneActions.includes(a.candidateId)) {
        chosen = a;
        break;
      }
    }

    // 如果所有候选都已做过，或者没有候选，停止
    if (!chosen || chosen.score < (opts.minScore || 5)) {
      history.push({
        step,
        type: 'stop',
        reason: !chosen ? 'no more actions' : `best score ${chosen.score} too low`,
        observation
      });
      break;
    }

    // 4. 执行
    let result;
    try {
      core.clickXY(chosen.x, chosen.y);
      result = { ok: true, x: chosen.x, y: chosen.y };
    } catch (e) {
      result = { ok: false, error: e.message };
    }

    doneActions.push(chosen.candidateId);
    history.push({
      step,
      type: chosen.type,
      candidateId: chosen.candidateId,
      name: chosen.name,
      score: chosen.score,
      x: chosen.x,
      y: chosen.y,
      result,
      observation
    });

    // 5. 短暂等待页面响应
    await sleep(opts.stepDelay || 500);

    // 6. 检查是否完成（goal 中的关键文本已匹配到窗口标题）
    const fg = core.getForegroundWindow();
    if (fg && fg.title) {
      const gt = goal.toLowerCase();
      if (fg.title.toLowerCase().includes(gt) || gt.includes(fg.title.toLowerCase())) {
        history.push({ step, type: 'goal_reached', title: fg.title });
        break;
      }
    }

    if (result.ok === false) {
      history.push({ step, type: 'action_failed', reason: result.error });
      break;
    }
  }

  // 写入总结
  const summary = {
    goal,
    totalSteps: history.length,
    lastObservation,
    history
  };
  require('fs').writeFileSync(path.join(runDir, 'summary.json'), JSON.stringify(summary, null, 2));

  return summary;
}

module.exports = {
  observeApp,
  rankForGoal,
  scoreAppCandidate,
  recommendAppActions,
  clickAppText,
  clickAppCandidate,
  typeAppText,
  focusAppWindow,
  runAppTask
};
