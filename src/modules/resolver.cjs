/**
 * resolver.cjs — 语义目标解析与点击模块 (V2)
 *
 * 按优先级解析目标:
 *   UIA element (from observation)
 *   → profile cache point
 *   → explicit xy
 *   → unresolved
 *
 * 导出:
 *   resolveTarget(targetSpec, observation, opts)
 *   resolveTargetByName(appId, targetName, observation, opts)
 *   clickResolvedTarget(resolved, opts)
 */

const uia = require('./uia.cjs');
const cache = require('./cache.cjs');
const input = require('./input.cjs');
const profile = require('./profile.cjs');

// ─── UIA 元素匹配 ──────────────────────────────────────────────

/**
 * 从 UIA 元素列表中根据 targetSpec.uia 条件匹配元素。
 * 支持 nameIncludes、idIncludes、controlTypes。
 *
 * @param {Array} elements — UIA 元素数组 [{name, id, type, rect}]
 * @param {Array} uiaSpecs — [{nameIncludes, idIncludes, controlTypes}]
 * @returns {{ element: object|null, confidence: number, reason: string }}
 */
function matchUiaElement(elements, uiaSpecs) {
  if (!elements || !Array.isArray(elements) || elements.length === 0) {
    return { element: null, confidence: 0, reason: 'no UIA elements available' };
  }
  if (!uiaSpecs || !Array.isArray(uiaSpecs) || uiaSpecs.length === 0) {
    return { element: null, confidence: 0, reason: 'no UIA specs defined in target' };
  }

  for (const spec of uiaSpecs) {
    if (!spec || typeof spec !== 'object') continue;

    const nameIncludes = (spec.nameIncludes || []).map(s => String(s).toLowerCase());
    const idIncludes = (spec.idIncludes || []).map(s => String(s).toLowerCase());
    const controlTypes = (spec.controlTypes || []).map(s => String(s).toLowerCase());

    for (const el of elements) {
      const elName = String(el.name || '').toLowerCase();
      const elId = String(el.id || '').toLowerCase();
      const elType = String(el.type || '').toLowerCase();
      let score = 0;
      let matchReasons = [];

      // Name match
      if (nameIncludes.length > 0) {
        const nameMatch = nameIncludes.some(ni => elName.includes(ni));
        if (!nameMatch) continue;
        score += 0.5;
        matchReasons.push(`name includes "${nameIncludes.find(ni => elName.includes(ni))}"`);
      }

      // ID match
      if (idIncludes.length > 0) {
        const idMatch = idIncludes.some(ii => elId.includes(ii));
        if (!idMatch) continue;
        score += 0.3;
        matchReasons.push(`id includes "${idIncludes.find(ii => elId.includes(ii))}"`);
      }

      // Control type match
      if (controlTypes.length > 0) {
        const typeMatch = controlTypes.some(ct => elType.includes(ct));
        if (!typeMatch) continue;
        score += 0.2;
        matchReasons.push(`controlType "${controlTypes.find(ct => elType.includes(ct))}"`);
      }

      // If we got here, this element matches
      const confidence = Math.min(score, 0.95); // cap at 0.95 for UIA
      return {
        element: el,
        confidence,
        reason: `UIA match: ${matchReasons.join(', ')}`
      };
    }
  }

  return { element: null, confidence: 0, reason: 'no UIA element matched the target spec' };
}

// ─── Cache 匹配 ────────────────────────────────────────────────

/**
 * 从缓存中查找目标坐标点。
 * @param {string[]} cacheKeys
 * @returns {{ point: {x,y}|null, confidence: number, reason: string }}
 */
function matchCachePoint(cacheKeys) {
  if (!cacheKeys || !Array.isArray(cacheKeys) || cacheKeys.length === 0) {
    return { point: null, confidence: 0, reason: 'no cache keys defined' };
  }

  for (const key of cacheKeys) {
    const cached = cache.getPoint(key);
    if (cached && typeof cached.x === 'number' && typeof cached.y === 'number') {
      return {
        point: { x: cached.x, y: cached.y, source: key },
        confidence: 0.6, // cache is less reliable than UIA
        reason: `cache hit for "${key}": (${cached.x}, ${cached.y})`
      };
    }
  }

  return { point: null, confidence: 0, reason: 'no cache hit for any key' };
}

// ─── 解析目标 ──────────────────────────────────────────────────

/**
 * 根据 targetSpec 和 observation 解析目标位置/元素。
 *
 * 解析优先级:
 *   1. UIA element (from observation.elements)
 *   2. Cache point (from profile cacheKeys)
 *   3. Explicit xy (from targetSpec)
 *   4. Unresolved
 *
 * @param {object} targetSpec — { name, risk, uia, cacheKeys, xy }
 * @param {object} [observation] — observe() 返回值, 含 uia.elements
 * @param {object} [opts] — { allowUiaFallback: boolean }
 * @returns {{
 *   ok: boolean,
 *   resolved: boolean,
 *   method: 'uia' | 'cache' | 'xy' | 'unresolved',
 *   risk: string,
 *   targetName: string,
 *   element: object|null,
 *   point: { x, y, source }|null,
 *   confidence: number,
 *   reason: string
 * }}
 */
function resolveTarget(targetSpec, observation, opts) {
  const options = opts || {};

  if (!targetSpec || typeof targetSpec !== 'object') {
    return {
      ok: false,
      resolved: false,
      method: 'unresolved',
      risk: 'low',
      targetName: targetSpec?.name || 'unknown',
      element: null,
      point: null,
      confidence: 0,
      reason: 'invalid targetSpec'
    };
  }

  const targetName = targetSpec.name || 'unknown';
  const risk = targetSpec.risk || 'low';

  // ─── 1. UIA matching ───────────────────────────────────────
  let elements = [];
  // Prefer observation.uia.elements
  if (observation && observation.uia && Array.isArray(observation.uia.elements)) {
    elements = observation.uia.elements;
  }

  // If observation has no uia elements, optionally fallback to dump
  if ((!elements || elements.length === 0) && options.allowUiaFallback !== false) {
    try {
      const ui = uia.dumpActiveWindowElements();
      if (ui && ui.ok && Array.isArray(ui.elements)) {
        elements = ui.elements;
      }
    } catch (e) {
      // fallback failed, continue
    }
  }

  if (targetSpec.uia && Array.isArray(targetSpec.uia) && targetSpec.uia.length > 0) {
    const uiaResult = matchUiaElement(elements, targetSpec.uia);
    if (uiaResult.element) {
      const point = uiaResult.element.rect
        ? {
            x: Math.round(uiaResult.element.rect.x + uiaResult.element.rect.w / 2),
            y: Math.round(uiaResult.element.rect.y + uiaResult.element.rect.h / 2),
            source: 'uia_center'
          }
        : null;

      return {
        ok: true,
        resolved: true,
        method: 'uia',
        risk,
        targetName,
        element: uiaResult.element,
        point,
        confidence: uiaResult.confidence,
        reason: uiaResult.reason
      };
    }
  }

  // ─── 2. Cache matching ─────────────────────────────────────
  if (targetSpec.cacheKeys && Array.isArray(targetSpec.cacheKeys)) {
    const cacheResult = matchCachePoint(targetSpec.cacheKeys);
    if (cacheResult.point) {
      return {
        ok: true,
        resolved: true,
        method: 'cache',
        risk,
        targetName,
        element: null,
        point: cacheResult.point,
        confidence: cacheResult.confidence,
        reason: cacheResult.reason
      };
    }
  }

  // ─── 3. Explicit xy ────────────────────────────────────────
  if (targetSpec.xy && typeof targetSpec.xy.x === 'number' && typeof targetSpec.xy.y === 'number') {
    const xyRisk = risk === 'high' ? 'high' : 'medium'; // keep high if spec is high
    return {
      ok: true,
      resolved: true,
      method: 'xy',
      risk: xyRisk,
      targetName,
      element: null,
      point: { x: targetSpec.xy.x, y: targetSpec.xy.y, source: 'profile_xy' },
      confidence: 0.3,
      reason: `explicit xy: (${targetSpec.xy.x}, ${targetSpec.xy.y})`
    };
  }

  // ─── 4. Unresolved ────────────────────────────────────────
  return {
    ok: true,
    resolved: false,
    method: 'unresolved',
    risk,
    targetName,
    element: null,
    point: null,
    confidence: 0,
    reason: `target "${targetName}" could not be resolved via UIA, cache, or xy`
  };
}

// ─── 按名称解析 ────────────────────────────────────────────────

/**
 * 按 appId + targetName 加载 profile 并解析目标。
 *
 * @param {string} appId — profile appId
 * @param {string} targetName — targets 中的键名
 * @param {object} [observation] — observe() 返回值
 * @param {object} [opts] — 透传给 resolveTarget 的选项
 * @returns {object} resolveTarget 相同返回结构
 */
function resolveTargetByName(appId, targetName, observation, opts) {
  try {
    const spec = profile.getTargetSpec(appId, targetName);
    if (!spec) {
      return {
        ok: false,
        resolved: false,
        method: 'unresolved',
        risk: 'low',
        targetName,
        element: null,
        point: null,
        confidence: 0,
        reason: `target "${targetName}" not found in profile "${appId}"`
      };
    }
    return resolveTarget(spec, observation, opts);
  } catch (e) {
    return {
      ok: false,
      resolved: false,
      method: 'unresolved',
      risk: 'low',
      targetName,
      element: null,
      point: null,
      confidence: 0,
      reason: `error resolving target: ${e.message}`
    };
  }
}

// ─── 点击已解析的目标 ──────────────────────────────────────────

/**
 * 根据 resolveTarget 的返回结果执行点击。
 *
 * 行为:
 *   - uia: 点击元素中心点 (优先于 UIA Invoke)
 *   - cache / xy: 点击 point
 *   - unresolved: 不操作，不点击
 *   - high risk 且 opts.confirmed !== true: 拒绝点击
 *
 * @param {object} resolved — resolveTarget() 的返回值
 * @param {object} [opts] — { confirmed: boolean }
 * @returns {{
 *   ok: boolean,
 *   clicked: boolean,
 *   method: string,
 *   risk: string,
 *   point: object|null,
 *   reason: string
 * }}
 */
function clickResolvedTarget(resolved, opts) {
  const options = opts || {};

  if (!resolved || !resolved.ok) {
    return { ok: false, clicked: false, method: 'none', risk: 'low', point: null, reason: 'invalid resolved target' };
  }

  if (!resolved.resolved) {
    return { ok: false, clicked: false, method: 'unresolved', risk: resolved.risk, point: null, reason: `target not resolved: ${resolved.reason}` };
  }

  // High risk check
  if (resolved.risk === 'high' && options.confirmed !== true) {
    return {
      ok: false,
      clicked: false,
      method: resolved.method,
      risk: 'high',
      point: resolved.point,
      reason: `HIGH RISK — target "${resolved.targetName}" requires confirmed=true to click. Use opts.confirmed=true after explicit user confirmation.`
    };
  }

  // Determine what to click
  let x, y;

  if (resolved.method === 'uia' && resolved.element && resolved.element.rect) {
    // Click element center
    x = Math.round(resolved.element.rect.x + resolved.element.rect.w / 2);
    y = Math.round(resolved.element.rect.y + resolved.element.rect.h / 2);
  } else if (resolved.point) {
    x = resolved.point.x;
    y = resolved.point.y;
  } else {
    return { ok: false, clicked: false, method: resolved.method, risk: resolved.risk, point: null, reason: 'no clickable point available' };
  }

  try {
    const result = input.clickXY(x, y);
    return {
      ok: true,
      clicked: true,
      method: resolved.method,
      risk: resolved.risk,
      point: { x, y, source: resolved.method },
      reason: `clicked (${x}, ${y}) via ${resolved.method} — ${result}`
    };
  } catch (e) {
    return {
      ok: false,
      clicked: false,
      method: resolved.method,
      risk: resolved.risk,
      point: { x, y },
      reason: `click failed: ${e.message}`
    };
  }
}

module.exports = {
  resolveTarget,
  resolveTargetByName,
  clickResolvedTarget,
  // internal exposed for testing
  matchUiaElement,
  matchCachePoint
};