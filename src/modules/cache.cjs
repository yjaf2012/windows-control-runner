/**
 * cache.cjs — 坐标缓存模块
 * 使用 JSON 文件持久化缓存坐标点
 */
const fs = require('fs');
const path = require('path');

const CACHE_PATH = path.join(__dirname, '..', '..', '.wcuc_cache.json');

function loadCache() {
  if (!fs.existsSync(CACHE_PATH)) {
    return { version: 'wcuc-cache-v1', points: {}, updatedAt: null };
  }
  const raw = fs.readFileSync(CACHE_PATH, 'utf8').replace(/^\uFEFF/, '');
  try {
    return JSON.parse(raw);
  } catch {
    return { version: 'wcuc-cache-v1', points: {}, updatedAt: null };
  }
}

function saveCache(c) {
  c.updatedAt = new Date().toISOString();
  fs.writeFileSync(CACHE_PATH, JSON.stringify(c, null, 2), 'utf8');
}

function cachePoint(name, x, y, meta) {
  const c = loadCache();
  c.points[name] = {
    x: Math.round(x),
    y: Math.round(y),
    meta: meta || {},
    updatedAt: new Date().toISOString(),
    hits: 0
  };
  saveCache(c);
  return c.points[name];
}

function getPoint(name) {
  const c = loadCache();
  return c.points[name] || null;
}

function clickCachedPoint(name) {
  const c = loadCache();
  const p = c.points[name];
  if (!p) throw new Error(`Cache point not found: ${name}`);
  p.hits = (p.hits || 0) + 1;
  p.lastHitAt = new Date().toISOString();
  saveCache(c);
  return { x: p.x, y: p.y, meta: p.meta };
}

function listPoints() {
  const c = loadCache();
  return Object.keys(c.points).map(name => ({ name, ...c.points[name] }));
}

function removePoint(name) {
  const c = loadCache();
  delete c.points[name];
  saveCache(c);
}

module.exports = { cachePoint, getPoint, clickCachedPoint, listPoints, removePoint };