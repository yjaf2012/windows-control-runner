/**
 * profile.cjs — 应用 Profile 加载和匹配模块 (V2)
 *
 * 管理 profiles/*.json 的加载、匹配、校验、目标查询。
 *
 * 导出:
 *   listProfiles()                                    — 枚举所有可用 profile
 *   loadProfile(appId)                                — 加载指定 profile
 *   matchProfile(observationOrWindow)                 — 根据窗口信息匹配 profile
 *   validateProfile(profile)                          — 校验 profile 结构合法性
 *   getTargetSpec(appId, targetName)                  — 获取目标 spec
 */

const fs = require('fs');
const path = require('path');

const PROFILES_DIR = path.join(__dirname, '..', '..', 'profiles');

// ─── 内部缓存 ──────────────────────────────────────────────────
const _profileCache = new Map(); // appId -> parsed profile

// ─── 枚举 profiles ─────────────────────────────────────────────
function listProfiles() {
  let files;
  try {
    files = fs.readdirSync(PROFILES_DIR);
  } catch (e) {
    return [];
  }
  const profiles = [];
  for (const f of files) {
    if (!f.endsWith('.json')) continue;
    const p = path.join(PROFILES_DIR, f);
    try {
      const raw = fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '');
      const obj = JSON.parse(raw);
      profiles.push({
        appId: obj.appId || f.replace(/\.json$/, ''),
        displayName: obj.displayName || obj.appId || f.replace(/\.json$/, ''),
        file: f,
        path: p
      });
    } catch (e) {
      // skip malformed
    }
  }
  return profiles;
}

// ─── 加载 profile ──────────────────────────────────────────────
function loadProfile(appId) {
  if (!appId || typeof appId !== 'string') {
    throw new Error(`loadProfile: invalid appId "${appId}"`);
  }
  const id = appId.toLowerCase().trim();

  // Check cache first
  if (_profileCache.has(id)) {
    return _profileCache.get(id);
  }

  // Try exact file name: profiles/{appId}.json
  let filePath = path.join(PROFILES_DIR, `${id}.json`);
  if (!fs.existsSync(filePath)) {
    // Try fallback: scan for matching appId inside files
    const allProfiles = listProfiles();
    for (const p of allProfiles) {
      if (p.appId.toLowerCase() === id) {
        filePath = p.path;
        break;
      }
    }
    if (!fs.existsSync(filePath)) {
      throw new Error(`loadProfile: profile not found for appId "${appId}"`);
    }
  }

  const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
  let profile;
  try {
    profile = JSON.parse(raw);
  } catch (e) {
    throw new Error(`loadProfile: JSON parse error for "${appId}": ${e.message}`);
  }

  // Normalize appId
  profile.appId = profile.appId || id;

  _profileCache.set(id, profile);
  return profile;
}

// ─── 匹配 profile ──────────────────────────────────────────────
/**
 * 根据窗口观察信息匹配 profile。
 *
 * @param {object} observationOrWindow — 包含过程名、窗口标题等信息的对象
 *   { processName?: string, title?: string }
 *   或 observe() 返回的 { uia: { processName, title }, foregroundWindow: { processName, title } }
 * @returns {{
 *   matched: boolean,
 *   appId: string|null,
 *   profile: object|null,
 *   score: number,
 *   reasons: string[]
 * }}
 */
function matchProfile(observationOrWindow) {
  if (!observationOrWindow) {
    return { matched: false, appId: null, profile: null, score: 0, reasons: [] };
  }

  // Normalize input — extract processName/title from various shapes
  let processName = '';
  let title = '';

  // From observation (observe() result shape: uia object)
  if (observationOrWindow.uia && typeof observationOrWindow.uia === 'object') {
    if (observationOrWindow.uia.processName) processName = String(observationOrWindow.uia.processName).toLowerCase();
    if (observationOrWindow.uia.title) title = String(observationOrWindow.uia.title).toLowerCase();
  }
  // From foregroundWindow
  if (observationOrWindow.foregroundWindow && typeof observationOrWindow.foregroundWindow === 'object') {
    if (observationOrWindow.foregroundWindow.processName) processName = String(observationOrWindow.foregroundWindow.processName).toLowerCase();
    if (observationOrWindow.foregroundWindow.title) title = String(observationOrWindow.foregroundWindow.title).toLowerCase();
  }
  // Direct fields
  if (!processName && observationOrWindow.processName) processName = String(observationOrWindow.processName).toLowerCase();
  if (!title && observationOrWindow.title) title = String(observationOrWindow.title).toLowerCase();

  if (!processName && !title) {
    return { matched: false, appId: null, profile: null, score: 0, reasons: [] };
  }

  const allProfiles = listProfiles();
  let bestMatch = null;
  let bestScore = 0;
  const bestReasons = [];

  for (const meta of allProfiles) {
    const profile = loadProfile(meta.appId);
    if (!profile) continue;

    const match = profile.windowMatch;
    if (!match) continue;

    const reasons = [];
    let score = 0;

    // Process name match
    const pnames = (match.processNames || []).map(n => String(n).toLowerCase());
    if (pnames.length > 0) {
      const found = pnames.some(pn => processName.includes(pn));
      if (found) {
        score += 0.6;
        reasons.push(`processName includes ${pnames.filter(pn => processName.includes(pn)).join(', ')}`);
      }
    }

    // Title match
    const titles = (match.titleIncludes || []).map(t => String(t).toLowerCase());
    if (titles.length > 0) {
      const found = titles.some(t => title.includes(t));
      if (found) {
        score += 0.4;
        reasons.push(`title includes ${titles.filter(t => title.includes(t)).join(', ')}`);
      }
    }

    // ClassNames match (reserved, not forced)
    if (match.classNames && Array.isArray(match.classNames) && match.classNames.length > 0) {
      // Not implemented as real class name matching requires user32, but count structure
      // This is just a placeholder for future use
    }

    if (score > bestScore) {
      bestScore = score;
      bestMatch = profile;
      bestReasons.length = 0;
      bestReasons.push(...reasons);
    }
  }

  if (bestMatch && bestScore > 0) {
    return {
      matched: true,
      appId: bestMatch.appId,
      profile: bestMatch,
      score: bestScore,
      reasons: bestReasons
    };
  }

  return { matched: false, appId: null, profile: null, score: 0, reasons: [] };
}

// ─── 校验 profile ──────────────────────────────────────────────
/**
 * 校验 profile 结构合法性。
 *
 * @param {object} profile
 * @returns {{ valid: boolean, errors: string[] }}
 */
function validateProfile(profile) {
  const errors = [];

  if (!profile) {
    return { valid: false, errors: ['profile is null/undefined'] };
  }

  // appId 非空
  if (!profile.appId || typeof profile.appId !== 'string') {
    errors.push('appId must be a non-empty string');
  }

  // windowMatch 存在
  if (!profile.windowMatch || typeof profile.windowMatch !== 'object') {
    errors.push('windowMatch must be an object');
  } else {
    if (!Array.isArray(profile.windowMatch.processNames) && !Array.isArray(profile.windowMatch.titleIncludes)) {
      errors.push('windowMatch must have at least processNames or titleIncludes as array');
    }
  }

  // targets 是 object
  if (!profile.targets || typeof profile.targets !== 'object' || Array.isArray(profile.targets)) {
    errors.push('targets must be a non-array object');
  } else {
    // Each target should have at least name
    for (const [key, target] of Object.entries(profile.targets)) {
      if (!target || typeof target !== 'object') {
        errors.push(`targets.${key} must be an object`);
      }
    }
  }

  // inputPolicy.enterAsSend 不能为 true
  if (profile.inputPolicy && profile.inputPolicy.enterAsSend === true) {
    errors.push('inputPolicy.enterAsSend must not be true — Enter is not the default send action');
  }

  return { valid: errors.length === 0, errors };
}

// ─── 获取目标 spec ─────────────────────────────────────────────
/**
 * 从 profile 中读取指定目标的 spec。
 *
 * @param {string} appId
 * @param {string} targetName
 * @returns {object|null}
 */
function getTargetSpec(appId, targetName) {
  const profile = loadProfile(appId);
  if (!profile) return null;
  if (!profile.targets || !profile.targets[targetName]) return null;

  const target = profile.targets[targetName];

  // Build a normalised targetSpec
  const spec = {
    name: targetName,
    risk: target.risk || (profile.riskPolicy && profile.riskPolicy[targetName]) || 'low',
    uia: target.uia || [],
    cacheKeys: target.cacheKeys || [],
    xy: target.xy || null
  };

  // If riskPolicy defines risk for this target, prefer it
  if (profile.riskPolicy && profile.riskPolicy[targetName]) {
    spec.risk = profile.riskPolicy[targetName];
  }

  return spec;
}

module.exports = {
  listProfiles,
  loadProfile,
  matchProfile,
  validateProfile,
  getTargetSpec
};