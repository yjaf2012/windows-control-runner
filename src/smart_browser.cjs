const fs = require('fs');
const path = require('path');
const cdp = require('./edge_cdp.cjs');
const core = require('./core.cjs');
const browserSafety = require('./browser_safety.cjs');

const ROOT = path.join(__dirname, '..');
const RUNS_DIR = path.join(ROOT, 'runs');

function stamp() {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function jsString(value) {
  return JSON.stringify(String(value));
}

async function connectCurrentPage(urlOrOpts) {
  const opts = typeof urlOrOpts === 'string' ? { navigate: urlOrOpts } : (urlOrOpts || {});
  const launch = await cdp.ensureEdgeCdp({ launchTimeoutMs: 10000 });
  if (opts.navigate || opts.url) {
    const navUrl = opts.navigate || opts.url;
    const page = await cdp.newPage(launch.port, navUrl);
    await cdp.navigate(page.cdp, navUrl, 2500);
    return { launch, page, closeOnDone: false };
  }

  const targets = await cdp.listTargets(launch.port);
  const pages = targets.filter(t => t.type === 'page' && t.url && t.url !== 'about:blank');
  // matchUrl keeps actions attached to the tab currently being worked on.
  let target;
  if (opts.matchUrl) {
    const base = opts.matchUrl.split('?')[0];
    target = pages.find(t => t.url === opts.matchUrl || t.url.startsWith(base));
  }
  target = target || pages[0] || targets.find(t => t.type === 'page');
  if (!target) {
    const page = await cdp.newPage(launch.port, 'about:blank');
    return { launch, page, closeOnDone: false };
  }

  await cdp.switchTab(launch.port, target.id).catch(() => ({}));
  const conn = new cdp.CdpConnection(target.webSocketDebuggerUrl);
  await conn.connect();
  await conn.send('Page.enable');
  await conn.send('Runtime.enable');
  return { launch, page: { target, cdp: conn }, closeOnDone: false };
}

function pageModelExpression(maxText) {
  return `(() => {
    const maxText = ${Number(maxText || 8000)};
    const isVisible = el => {
      const r = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return r.width > 1 && r.height > 1 && style.visibility !== 'hidden' && style.display !== 'none' && r.bottom >= 0 && r.right >= 0 && r.top <= innerHeight && r.left <= innerWidth;
    };
    const roleOf = el => {
      if (el.matches('button,[role=button]')) return 'button';
      if (el.matches('a[href]')) return 'link';
      if (el.matches('input,textarea,select,[contenteditable=true]')) return 'input';
      if (el.matches('video,canvas,img')) return 'media';
      const cls = String(el.className || '').toLowerCase();
      if (/card|feed|item|video|post/.test(cls)) return 'card';
      return 'element';
    };
    const rectOf = el => {
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), cx: Math.round(r.x + r.width / 2), cy: Math.round(r.y + r.height / 2) };
    };
    const textOf = el => {
      const selected = el.tagName && el.tagName.toLowerCase() === 'select' ? (el.selectedOptions && el.selectedOptions[0] ? el.selectedOptions[0].textContent : '') : '';
      return (el.innerText || selected || el.value || el.alt || el.title || el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.getAttribute('data-v') || '').replace(/\s+/g, ' ').trim();
    };
    const selectorOf = el => {
      if (el.id) return '#' + CSS.escape(el.id);
      const tag = el.tagName.toLowerCase();
      const aria = el.getAttribute('aria-label');
      if (aria && aria.length < 80) return tag + '[aria-label=' + JSON.stringify(aria) + ']';
      return tag;
    };
    const candidates = [];
    const seen = new Set();
    const push = el => {
      if (!el || seen.has(el) || !isVisible(el)) return;
      seen.add(el);
      const r = rectOf(el);
      const text = textOf(el);
      const role = roleOf(el);
      if (!text && role === 'element' && r.w < 120 && r.h < 80) return;
      candidates.push({
        id: 'c' + candidates.length,
        role,
        tag: el.tagName.toLowerCase(),
        text: text.slice(0, 180),
        href: el.href || '',
        selector: selectorOf(el),
        rect: r,
        className: String(el.className || '').slice(0, 100),
        zIndex: getComputedStyle(el).zIndex || ''
      });
    };

    document.querySelectorAll('button,[role=button],a[href],input,textarea,select,[contenteditable=true],video,canvas,img,[class*=card],[class*=Card],[class*=feed],[class*=Feed],[class*=item],[class*=Item],[class*=video],[class*=Video],[onclick],[data-v]').forEach(push);

    const scrollContainers = [];
    document.querySelectorAll('body,main,section,div,aside').forEach(el => {
      if (!isVisible(el)) return;
      const style = getComputedStyle(el);
      const canScroll = el.scrollHeight > el.clientHeight + 80 || el.scrollWidth > el.clientWidth + 80;
      if (!canScroll) return;
      const r = rectOf(el);
      if (r.w < 120 || r.h < 120) return;
      scrollContainers.push({
        id: 's' + scrollContainers.length,
        tag: el.tagName.toLowerCase(),
        text: textOf(el).slice(0, 120),
        selector: selectorOf(el),
        rect: r,
        scrollTop: el.scrollTop,
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
        overflowY: style.overflowY,
        className: String(el.className || '').slice(0, 100)
      });
    });

    const overlays = [];
    document.querySelectorAll('body *').forEach(el => {
      if (!isVisible(el)) return;
      const style = getComputedStyle(el);
      const pos = style.position;
      const z = parseInt(style.zIndex || '0', 10) || 0;
      if (pos !== 'fixed' && pos !== 'sticky' && z < 10) return;
      const r = rectOf(el);
      if (r.w < 180 || r.h < 120) return;
      overlays.push({ id: 'o' + overlays.length, tag: el.tagName.toLowerCase(), text: textOf(el).slice(0, 160), selector: selectorOf(el), rect: r, position: pos, zIndex: style.zIndex || '', className: String(el.className || '').slice(0, 100) });
    });

    const inputValues = Array.from(document.querySelectorAll('input,textarea,select')).map(function(el){return (el.id||el.name||'')+'='+el.value;}).filter(Boolean).join('|');
    return {
      url: location.href,
      title: document.title,
      viewport: { w: innerWidth, h: innerHeight },
      inputValues: inputValues,
      text: (document.body ? document.body.innerText : '').slice(0, maxText),
      candidates: candidates.slice(0, 160),
      scrollContainers: scrollContainers.slice(0, 40),
      overlays: overlays.slice(0, 40)
    };
  })()`;
}

async function observePage(opts = {}) {
  const runDir = opts.runDir || path.join(RUNS_DIR, `smart-observe-${stamp()}`);
  fs.mkdirSync(runDir, { recursive: true });
  // matchUrl: connect to the specific tab we're working on
  const connOpts = opts.url ? { navigate: opts.url } : (opts.matchUrl ? { matchUrl: opts.matchUrl } : undefined);
  const session = await connectCurrentPage(connOpts);
  try {
    await sleep(opts.waitMs || 1000);
    const model = await cdp.evalJs(session.page.cdp, pageModelExpression(opts.maxText || 8000));
    const screenshot = await cdp.capturePage(session.page.cdp, path.join(runDir, 'target.png'));
    const result = { ok: true, runDir, model, screenshot };
    fs.writeFileSync(path.join(runDir, 'observe.json'), JSON.stringify(result, null, 2), 'utf8');
    return result;
  } finally {
    if (opts.close !== false) {
      try { session.page.cdp.close(); } catch {}
    }
  }
}

function scoreCandidate(candidate, query) {
  const q = String(query || '').toLowerCase();
  const text = String(candidate.text || '').toLowerCase();
  let score = 0;
  if (!q) score += 1;
  if (text === q) score += 100;
  if (text.includes(q)) score += 50;
  if (q && q.split(/\s+/).some(part => part && text.includes(part))) score += 15;
  if ((candidate.role === 'button' || candidate.role === 'link') && candidate.text) score += 8;
  if (candidate.role === 'card' || candidate.role === 'media') score += 5;
  if (candidate.rect && candidate.rect.w > 80 && candidate.rect.h > 30) score += 3;
  return score;
}

async function clickAt(pageCdp, x, y) {
  await pageCdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 }, 8000);
  await sleep(70);
  await pageCdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 }, 8000);
}

async function clickCandidate(candidateId, opts = {}) {
  const session = await connectCurrentPage(opts.url ? { navigate: opts.url } : { matchUrl: opts.matchUrl });
  const before = await cdp.evalJs(session.page.cdp, pageModelExpression(4000));
  const candidate = before.candidates.find(c => c.id === candidateId) || before.candidates[Number(candidateId)] || null;
  if (!candidate) return { ok: false, reason: `candidate not found: ${candidateId}`, before };

  let method = 'coordinate';
  try {
    if (candidate.selector && candidate.selector !== candidate.tag) {
      const clicked = await cdp.evalJs(session.page.cdp, `(() => { const el = document.querySelector(${jsString(candidate.selector)}); if (!el) return false; el.click(); return true; })()`);
      if (clicked) method = 'dom';
      else await clickAt(session.page.cdp, candidate.rect.cx, candidate.rect.cy);
    } else {
      await clickAt(session.page.cdp, candidate.rect.cx, candidate.rect.cy);
    }
  } catch {
    await clickAt(session.page.cdp, candidate.rect.cx, candidate.rect.cy);
  }

  await sleep(opts.waitMs || 1200);
  const after = await cdp.evalJs(session.page.cdp, pageModelExpression(4000));
  const changed = before.url !== after.url || before.text.slice(0, 1000) !== after.text.slice(0, 1000) || before.overlays.length !== after.overlays.length;
  try { session.page.cdp.close(); } catch {}
  return { ok: true, method, candidate, changed, before: { url: before.url, overlays: before.overlays.length }, after: { url: after.url, overlays: after.overlays.length, text: after.text.slice(0, 1200) } };
}

async function clickText(text, opts = {}) {
  const observed = await observePage({ url: opts.url, maxText: 4000, waitMs: opts.waitMs || 500 });
  const ranked = observed.model.candidates
    .map(c => ({ candidate: c, score: scoreCandidate(c, text) }))
    .filter(x => x.score > 0)
    .sort((a, b) => b.score - a.score);
  if (!ranked.length) return { ok: false, reason: `no candidate for text: ${text}`, observed };
  return await clickCandidate(ranked[0].candidate.id, opts);
}

async function scrollContainer(intent, opts = {}) {
  const session = await connectCurrentPage(opts.url);
  const before = await cdp.evalJs(session.page.cdp, pageModelExpression(4000));
  let target = null;
  if (opts.containerId) target = before.scrollContainers.find(s => s.id === opts.containerId);
  if (!target) {
    const hasModal = /modal_id=/.test(before.url) || before.overlays.some(o => Number(o.zIndex) >= 500 || /modal|overlay|slide|fullscreen|video/i.test(o.className || ''));
    const activeWords = /(send|speed|fullscreen|video|player|comment|reply|shop|related)/i;
    target = before.scrollContainers
      .map(s => {
        let score = 0;
        score += scoreCandidate({ ...s, role: 'container' }, intent);
        const area = s.rect.w * s.rect.h;
        if (area > 200000) score += 3;
        if (hasModal && s.rect.x <= 5 && s.rect.y <= 5 && s.rect.w >= before.viewport.w * 0.85 && s.rect.h >= before.viewport.h * 0.85) score += 40;
        if (/modal|overlay|slide|fullscreen|video/i.test(s.className || '') || /slider|slidelist|video/i.test(s.selector || '')) score += 35;
        if (activeWords.test(s.text || '')) score += 25;
        if (/auto|scroll|hidden/.test(s.overflowY || '')) score += 5;
        if ((s.scrollHeight || 0) > (s.clientHeight || 0) + 80) score += 10;
        return { container: s, score };
      })
      .sort((a, b) => b.score - a.score)[0]?.container;
  }
  if (!target) {
    await cdp.evalJs(session.page.cdp, `window.scrollBy(0, ${Number(opts.deltaY || 700)})`);
    await sleep(opts.waitMs || 800);
    const afterWindow = await cdp.evalJs(session.page.cdp, pageModelExpression(4000));
    try { session.page.cdp.close(); } catch {}
    return { ok: true, method: 'window', after: { text: afterWindow.text.slice(0, 1200), url: afterWindow.url } };
  }

  const result = await cdp.evalJs(session.page.cdp, `(() => {
    const containers = Array.from(document.querySelectorAll('body,main,section,div,aside')).filter(el => {
      const r = el.getBoundingClientRect();
      return Math.round(r.x) === ${target.rect.x} && Math.round(r.y) === ${target.rect.y} && Math.round(r.width) === ${target.rect.w} && Math.round(r.height) === ${target.rect.h};
    });
    const el = containers[0];
    if (!el) return { ok: false, reason: 'container not found by rect' };
    const before = el.scrollTop;
    el.scrollTop = el.scrollTop + ${Number(opts.deltaY || 700)};
    el.dispatchEvent(new Event('scroll', { bubbles: true }));
    return { ok: true, before, after: el.scrollTop, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight };
  })()`);
  let wheelFallback = null;
  if (!result.ok || result.after === result.before) {
    try {
      await session.page.cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: target.rect.cx, y: target.rect.cy, deltaX: 0, deltaY: Number(opts.deltaY || 700) }, 8000);
      wheelFallback = { ok: true, x: target.rect.cx, y: target.rect.cy, deltaY: Number(opts.deltaY || 700) };
    } catch (error) {
      wheelFallback = { ok: false, error: error.message };
    }
  }
  await sleep(opts.waitMs || 1000);
  const after = await cdp.evalJs(session.page.cdp, pageModelExpression(4000));
  try { session.page.cdp.close(); } catch {}
  return { ok: result.ok !== false || (wheelFallback && wheelFallback.ok), target, result, wheelFallback, after: { text: after.text.slice(0, 1600), url: after.url } };
}

async function waitForText(text, opts = {}) {
  const session = await connectCurrentPage(opts.url);
  const timeoutMs = opts.timeoutMs || 15000;
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const state = await cdp.evalJs(session.page.cdp, `(() => ({ url: location.href, title: document.title, text: document.body ? document.body.innerText : '' }))()`);
    if (state.text.includes(text)) {
      try { session.page.cdp.close(); } catch {}
      return { ok: true, state: { url: state.url, title: state.title, text: state.text.slice(Math.max(0, state.text.indexOf(text) - 300), state.text.indexOf(text) + 1000) } };
    }
    await sleep(500);
  }
  return { ok: false, reason: `text not found: ${text}` };
}

function tokenizeGoal(goal) {
  return String(goal || '')
    .toLowerCase()
    .replace(/[\p{P}\p{S}]+/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 30);
}

function inferGoalHints(goal) {
  const raw = String(goal || '');
  const lower = raw.toLowerCase();
  const tokens = tokenizeGoal(goal);
  const hints = [];
  const add = value => { if (value && !hints.includes(value)) hints.push(value); };

  tokens.forEach(add);
  ['search', 'comment', 'reply', 'review', 'price', 'buy', 'shop', 'cart', 'product', 'video', 'image', 'upload', 'download', 'login'].forEach(word => {
    if (lower.includes(word)) add(word);
  });

  // Keep user terms from the original goal without hard-coded site dictionaries.
  raw.split(/\s+/).filter(Boolean).slice(0, 20).forEach(add);
  for (const match of raw.matchAll(/[^\x00-\x7F]{2,}/g)) {
    const phrase = match[0];
    add(phrase);
    for (let size = 2; size <= Math.min(6, phrase.length); size += 1) {
      for (let i = 0; i <= phrase.length - size && hints.length < 80; i += 1) {
        add(phrase.slice(i, i + size));
      }
    }
  }
  return hints;
}

function textMatchesAny(text, hints) {
  const value = String(text || '').toLowerCase();
  return hints.some(hint => {
    const h = String(hint || '').toLowerCase();
    return h && value.includes(h);
  });
}

function isTinyRect(rect) {
  return rect && (rect.w < 8 || rect.h < 8);
}

function goalHasAny(goal, words) {
  const lower = String(goal || '').toLowerCase();
  return words.some(word => lower.includes(word));
}

function candidateRisk(candidate) {
  const target = [candidate.selector, candidate.text, candidate.className, candidate.href].filter(Boolean).join(' ');
  return browserSafety.classifyBrowserAction({ type: 'click', target });
}

function rankForGoal(model, goal) {
  const hints = inferGoalHints(goal);
  const q = hints.join(' ');
  const candidateRanks = model.candidates
    .map(candidate => {
      let score = scoreCandidate(candidate, q);
      const text = String(candidate.text || '');
      const textLower = text.toLowerCase();
      const cls = String(candidate.className || '');
      const clsLower = cls.toLowerCase();
      const role = String(candidate.role || '');
      for (const hint of hints) {
        const h = String(hint || '').toLowerCase();
        if (h && textLower.includes(h)) score += 40;
        if (h && clsLower.includes(h)) score += 10;
      }
      if (goalHasAny(goal, ['comment', 'reply', 'review']) && /comment|reply|review/i.test(text + cls)) score += 80;
      if (goalHasAny(goal, ['product', 'shop', 'buy', 'price', 'cart']) && /shop|product|price|cart|buy|mall|sku|item/i.test(text + cls)) score += 80;
      if (goalHasAny(goal, ['video', 'play', 'watch']) && (role === 'media' || role === 'card' || /video|card|feed/i.test(cls))) score += 30;
      return { candidate, score };
    })
    .filter(item => item.score > 0 && !isTinyRect(item.candidate.rect))
    .sort((a, b) => b.score - a.score)
    .slice(0, 20);

  const containerRanks = model.scrollContainers
    .map(container => {
      let score = scoreCandidate({ ...container, role: 'container' }, q);
      const text = String(container.text || '').toLowerCase();
      const cls = String(container.className || '');
      const scrollRoom = Math.max(0, (container.scrollHeight || 0) - (container.clientHeight || 0));
      if (scrollRoom > 1000) score += 40;
      else if (scrollRoom > 200) score += 20;
      if (/modal|overlay|slide|fullscreen|video|list|feed/i.test(cls)) score += 20;
      for (const hint of hints) {
        const h = String(hint || '').toLowerCase();
        if (h && text.includes(h)) score += 30;
      }
      return { container, score };
    })
    .filter(item => item.score > 0 && !isTinyRect(item.container.rect))
    .sort((a, b) => b.score - a.score)
    .slice(0, 10);

  return { hints, candidates: candidateRanks, containers: containerRanks };
}

function recommendNextActions(model, goal, opts = {}) {
  const ranked = rankForGoal(model, goal);
  const actions = [];
  const blockedActions = [];
  const safeCandidates = ranked.candidates.filter(item => {
    const risk = candidateRisk(item.candidate);
    item.risk = risk;
    if (risk.level === 'high' && opts.confirmed !== true) {
      blockedActions.push({ action: 'browser-click-candidate', args: [item.candidate.id], reason: risk.reason, candidate: item.candidate, risk });
      return false;
    }
    return true;
  });
  const top = safeCandidates[0]?.candidate;
  const topContainer = ranked.containers[0]?.container;
  const text = model.text || '';

  if (top) actions.push({ action: 'browser-click-candidate', args: [top.id], reason: 'best visible candidate for goal', candidate: top });
  if (ranked.hints.length) actions.push({ action: 'browser-click-text', args: [ranked.hints[0]], reason: 'try visible text matching goal hint' });
  if (topContainer) actions.push({ action: 'browser-scroll-container', args: [ranked.hints[0] || ''], reason: 'scroll likely relevant container', container: topContainer });
  if (goalHasAny(goal, ['comment', 'reply', 'review']) && !/comment|reply|review/i.test(text)) actions.push({ action: 'browser-scroll-container', args: ['comment'], reason: 'comments not visible yet; scroll current active container' });
  if (goalHasAny(goal, ['search'])) actions.push({ action: 'browser-click-text', args: ['search'], reason: 'search intent detected' });

  return { ranked, actions: actions.slice(0, 8), blockedActions: blockedActions.slice(0, 8) };
}

function chooseNextAction(model, goal, history = [], opts = {}) {
  const recommendations = recommendNextActions(model, goal, opts);
  const seenClicks = new Set(history.filter(step => step.action === 'click').map(step => step.targetId));
  const blocked = [];
  const topClick = recommendations.ranked.candidates.find(item => {
    if (seenClicks.has(item.candidate.id)) return false;
    const risk = candidateRisk(item.candidate);
    item.risk = risk;
    if (risk.level === 'high' && opts.confirmed !== true) {
      blocked.push({ candidate: item.candidate, score: item.score, risk });
      return false;
    }
    return true;
  });
  if (topClick && topClick.score >= 20) {
    return { type: 'click', targetId: topClick.candidate.id, candidate: topClick.candidate, score: topClick.score, risk: topClick.risk || candidateRisk(topClick.candidate), reason: 'highest ranked visible element' };
  }

  const topContainer = recommendations.ranked.containers[0];
  if (topContainer && topContainer.score >= 10) {
    return { type: 'scroll', hint: recommendations.ranked.hints[0] || '', containerId: topContainer.container.id, container: topContainer.container, score: topContainer.score, reason: 'best ranked scrollable region' };
  }

  if (blocked.length) return { type: 'blocked', reason: 'only high-risk matching actions found', blocked, recommendations };
  return { type: 'observe', reason: 'no confident action available', recommendations };
}

async function runSmartTask(goal, opts = {}) {
  const maxSteps = Number(opts.maxSteps || 6);
  const runDir = opts.runDir || path.join(RUNS_DIR, `smart-agent-${stamp()}`);
  fs.mkdirSync(runDir, { recursive: true });
  const steps = [];
  let url = opts.url;
  let finalObservation = null;

  for (let i = 0; i < maxSteps; i += 1) {
    const observed = await observePage({ url, runDir: path.join(runDir, `step-${String(i + 1).padStart(2, '0')}`), maxText: opts.maxText || 8000, waitMs: opts.waitMs || 1000 });
    finalObservation = observed;
    url = undefined;

    const hints = inferGoalHints(goal);
    const pageText = observed.model.text || '';
    const satisfied = hints.length > 0 && textMatchesAny(pageText, hints) && steps.length > 0;
    const decision = chooseNextAction(observed.model, goal, steps, opts);
    const step = { index: i + 1, url: observed.model.url, title: observed.model.title, decision, counts: { candidates: observed.model.candidates.length, scrollContainers: observed.model.scrollContainers.length, overlays: observed.model.overlays.length } };

    if (satisfied && opts.stopOnMatch !== false) {
      step.stopped = 'goal terms visible after action';
      steps.push(step);
      break;
    }

    if (decision.type === 'click') {
      const clickResult = await clickCandidate(decision.targetId, { waitMs: opts.actionWaitMs || 1200 });
      step.action = 'click';
      step.targetId = decision.targetId;
      step.result = { ok: clickResult.ok, changed: clickResult.changed, method: clickResult.method, after: clickResult.after };
      steps.push(step);
      continue;
    }

    if (decision.type === 'scroll') {
      const scrollResult = await scrollContainer(decision.hint, { containerId: decision.containerId, waitMs: opts.actionWaitMs || 1000 });
      step.action = 'scroll';
      step.result = { ok: scrollResult.ok, target: scrollResult.target, after: scrollResult.after, wheelFallback: scrollResult.wheelFallback };
      steps.push(step);
      continue;
    }

    if (decision.type === 'blocked') {
      step.action = 'blocked';
      step.result = { ok: false, reason: decision.reason, blocked: decision.blocked };
      steps.push(step);
      break;
    }

    step.action = 'stop';
    step.result = { ok: false, reason: decision.reason };
    steps.push(step);
    break;
  }

  const result = {
    ok: true,
    goal,
    runDir,
    steps,
    final: finalObservation ? {
      url: finalObservation.model.url,
      title: finalObservation.model.title,
      summary: finalObservation.model.text.slice(0, 2400),
      screenshot: finalObservation.screenshot,
      recommendations: recommendNextActions(finalObservation.model, goal)
    } : null
  };
  fs.writeFileSync(path.join(runDir, 'agent-result.json'), JSON.stringify(result, null, 2), 'utf8');
  return result;
}
async function planSmartTask(goal, opts = {}) {
  const observed = await observePage({ url: opts.url, maxText: opts.maxText || 8000, waitMs: opts.waitMs || 1200 });
  const recommendations = recommendNextActions(observed.model, goal);
  return {
    ok: true,
    goal,
    runDir: observed.runDir,
    page: { url: observed.model.url, title: observed.model.title, viewport: observed.model.viewport },
    summary: observed.model.text.slice(0, 1800),
    counts: {
      candidates: observed.model.candidates.length,
      scrollContainers: observed.model.scrollContainers.length,
      overlays: observed.model.overlays.length
    },
    recommendations,
    screenshot: observed.screenshot
  };
}

module.exports = { observePage, clickText, clickCandidate, scrollContainer, waitForText, connectCurrentPage, planSmartTask, runSmartTask, recommendNextActions, rankForGoal, chooseNextAction };
