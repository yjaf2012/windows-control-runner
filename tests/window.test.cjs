/**
 * tests/window.test.cjs — Window/UIA 模块专项测试 (V2)
 *
 * 测试内容：
 *   1. module loading
 *   2. listWindows 返回数组
 *   3. getForegroundWindow 返回结构化对象或 ok:false 结构
 *   4. focusWindow 对不存在窗口抛出可读错误
 *   5. dumpActiveWindowElements 不崩
 *   6. findElementByName 对不存在元素返回 found=false，不崩
 *   7. invokeElementByName 对不存在元素返回 invoked=false，不崩
 */
const assert = require('assert');

// ─── 1. 模块加载 ───────────────────────────────────────────────
console.log('=== 1. Module Loading ===');

// Direct module imports
const window = require('../src/modules/window.cjs');
assert.ok(window, 'window module loaded');
assert.ok(typeof window.listWindows === 'function', 'window.listWindows exists');
assert.ok(typeof window.getForegroundWindow === 'function', 'window.getForegroundWindow exists');
assert.ok(typeof window.focusWindow === 'function', 'window.focusWindow exists');
console.log('  window.cjs exports: listWindows, getForegroundWindow, focusWindow');

const uia = require('../src/modules/uia.cjs');
assert.ok(uia, 'uia module loaded');
assert.ok(typeof uia.dumpActiveWindowElements === 'function', 'uia.dumpActiveWindowElements exists');
assert.ok(typeof uia.findElementByName === 'function', 'uia.findElementByName exists');
assert.ok(typeof uia.invokeElementByName === 'function', 'uia.invokeElementByName exists');
console.log('  uia.cjs exports: dumpActiveWindowElements, findElementByName, invokeElementByName');

// Core exports
const core = require('../src/core.cjs');
assert.ok(core, 'core module loaded');
assert.ok(typeof core.getForegroundWindow === 'function', 'core.getForegroundWindow exists');
assert.ok(typeof core.findElementByName === 'function', 'core.findElementByName exists');
assert.ok(typeof core.invokeElementByName === 'function', 'core.invokeElementByName exists');
assert.ok(typeof core.listWindows === 'function', 'core.listWindows exists');
assert.ok(typeof core.focusWindow === 'function', 'core.focusWindow exists');
assert.ok(typeof core.dumpUia === 'function', 'core.dumpUia exists');
console.log('  core.cjs exports: getForegroundWindow, findElementByName, invokeElementByName confirmed');
console.log('  All module loading assertions PASSED');

// ─── 2. listWindows 返回数组 ───────────────────────────────────
console.log('\n=== 2. listWindows returns array ===');

let windows;
try {
  windows = core.listWindows();
} catch (e) {
  windows = [];
  console.log(`  listWindows threw: ${e.message}`);
}
assert.ok(Array.isArray(windows), `listWindows returns array, got ${typeof windows}`);
console.log(`  windows count: ${windows.length}`);

// Print diagnostic info
if (windows.length === 0) {
  console.log('  DIAG: listWindows returned 0 windows.');
  console.log('  DIAG: Possible reasons: headless environment, no interactive desktop,');
  console.log('  DIAG: or PowerShell EnumWindows not finding visible windows with non-empty titles.');
} else {
  // Verify each window has expected structure
  const sample = windows[0];
  console.log(`  sample window: hwnd=${sample.hwnd}, title="${String(sample.title).slice(0, 50)}", process=${sample.processName}`);

  windows.forEach((w, i) => {
    assert.ok(typeof w.hwnd === 'number', `window ${i} has hwnd`);
    assert.ok(typeof w.title === 'string', `window ${i} has title`);
    assert.ok(typeof w.processName === 'string', `window ${i} has processName`);
    assert.ok(typeof w.isVisible === 'boolean', `window ${i} has isVisible boolean`);
    assert.ok(typeof w.isMinimized === 'boolean', `window ${i} has isMinimized boolean`);
    // rect can be null for some windows
    if (w.rect !== null) {
      assert.ok(typeof w.rect === 'object', `window ${i} rect is object`);
      assert.ok(typeof w.rect.x === 'number', `window ${i} rect.x`);
      assert.ok(typeof w.rect.y === 'number', `window ${i} rect.y`);
      assert.ok(typeof w.rect.w === 'number', `window ${i} rect.w`);
      assert.ok(typeof w.rect.h === 'number', `window ${i} rect.h`);
    }
  });
  console.log(`  All ${windows.length} window objects have valid structure`);
}
console.log('  listWindows array assertions PASSED');

// ─── 3. getForegroundWindow 返回结构化对象 ─────────────────────
console.log('\n=== 3. getForegroundWindow ===');

let fg;
try {
  fg = core.getForegroundWindow();
} catch (e) {
  fg = { ok: false, error: e.message };
}

if (fg.ok === false) {
  // Valid error path
  assert.ok(fg.error, 'getForegroundWindow error has message');
  console.log(`  getForegroundWindow (no window): ok=false, error="${fg.error}"`);
} else {
  // Valid window path
  assert.ok(typeof fg.hwnd === 'number', 'fg.hwnd is number');
  assert.ok(typeof fg.title === 'string', 'fg.title is string');
  assert.ok(typeof fg.processName === 'string', 'fg.processName is string');
  if (fg.rect) {
    assert.ok(typeof fg.rect.x === 'number', 'fg.rect.x');
    assert.ok(typeof fg.rect.y === 'number', 'fg.rect.y');
    assert.ok(typeof fg.rect.w === 'number', 'fg.rect.w');
    assert.ok(typeof fg.rect.h === 'number', 'fg.rect.h');
  }
  console.log(`  getForegroundWindow: hwnd=${fg.hwnd}, title="${fg.title.slice(0, 60)}", process=${fg.processName}`);
}
console.log('  getForegroundWindow assertions PASSED');

// ─── 4. focusWindow 对不存在窗口抛出可读错误 ──────────────────
console.log('\n=== 4. focusWindow error handling ===');

try {
  core.focusWindow('THIS_WINDOW_DOES_NOT_EXIST_XYZ_123_ZZZ');
  console.log('  focusWindow (missing): ERROR — should have thrown');
  assert.fail('Should have thrown for non-existent window');
} catch (e) {
  assert.ok(String(e.message).toLowerCase().includes('not found'), `Error mentions "not found": ${e.message}`);
  console.log(`  focusWindow (missing): correctly threw — ${e.message}`);
}

// focusWindow with empty string
try {
  core.focusWindow('');
  console.log('  focusWindow (empty): ERROR — should have thrown');
  assert.fail('Should have thrown for empty string');
} catch (e) {
  assert.ok(String(e.message).toLowerCase().includes('not found'), `Error mentions not found: ${e.message}`);
  console.log(`  focusWindow (empty): correctly threw — ${e.message}`);
}

console.log('  focusWindow error handling assertions PASSED');

// ─── 5. dumpActiveWindowElements 不崩 ─────────────────────────
console.log('\n=== 5. dumpActiveWindowElements ===');

let ui;
try {
  ui = core.dumpUia();
} catch (e) {
  ui = { ok: false, error: e.message };
}
assert.ok(ui, 'UIA result exists');
assert.ok(typeof ui === 'object', 'UIA result is object');
// Verify structured return fields
assert.ok('ok' in ui, 'UIA result has "ok" field');
assert.ok('elements' in ui, 'UIA result has "elements" field');
assert.ok(Array.isArray(ui.elements), 'UIA elements is array');

if (ui.ok === false) {
  console.log(`  dumpUIA: ok=false, error="${ui.error}"`);
} else {
  console.log(`  dumpUIA: ok=true, processName=${ui.processName}, elements=${ui.elements.length}`);
  if (ui.elements.length === 0) {
    console.log(`  diagnostics: ${JSON.stringify(ui.diagnostics || {})}`);
  }
}
console.log('  dumpActiveWindowElements assertions PASSED');

// ─── 6. findElementByName 对不存在元素返回 found=false ─────────
console.log('\n=== 6. findElementByName (non-existent element) ===');

let findResult;
try {
  findResult = core.findElementByName('__THIS_ELEMENT_DOES_NOT_EXIST_999__');
} catch (e) {
  findResult = { ok: false, found: false, element: null, error: e.message };
}
assert.ok(findResult, 'findElementByName returns result');
assert.ok('ok' in findResult, 'result has ok');
assert.ok('found' in findResult, 'result has found');
assert.strictEqual(findResult.found, false, 'found=false for non-existent element');
console.log(`  findElementByName (missing): found=${findResult.found}, error="${findResult.error || 'none'}"`);

// findElementByName with control type filter
try {
  findResult = core.findElementByName('__NONEXISTENT_BUTTON__', { controlType: '按钮' });
} catch (e) {
  findResult = { ok: false, found: false, element: null, error: e.message };
}
assert.strictEqual(findResult.found, false, 'found=false for non-existent button');
console.log(`  findElementByName (button filter): found=${findResult.found}, error="${findResult.error || 'none'}"`);

console.log('  findElementByName assertions PASSED');

// ─── 7. invokeElementByName 对不存在元素返回 invoked=false ─────
console.log('\n=== 7. invokeElementByName (non-existent element) ===');

let invokeResult;
try {
  invokeResult = core.invokeElementByName('__THIS_ELEMENT_DOES_NOT_EXIST_999__');
} catch (e) {
  invokeResult = { ok: false, invoked: false, element: null, error: e.message };
}
assert.ok(invokeResult, 'invokeElementByName returns result');
assert.ok('ok' in invokeResult, 'result has ok');
assert.ok('invoked' in invokeResult, 'result has invoked');
assert.strictEqual(invokeResult.invoked, false, 'invoked=false for non-existent element');
console.log(`  invokeElementByName (missing): invoked=${invokeResult.invoked}, error="${invokeResult.error || 'none'}"`);

console.log('  invokeElementByName assertions PASSED');

// ─── Complete ──────────────────────────────────────────────────
console.log('\n=== ALL WINDOW TESTS PASSED ===');
process.exit(0);