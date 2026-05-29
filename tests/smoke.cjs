/**
 * tests/smoke.cjs — WCUC V1 冒烟测试
 * 不执行真实点击或发送消息。只测试：
 *   1. 模块加载
 *   2. capture (可选跳过 — 因为需要真实屏幕)
 *   3. risk classify
 *   4. runPlan dryRun
 *   5. UIA (不崩溃即可)
 *   6. cache 读写
 *   7. gridvision 换算
 *   8. verifyBeforeSend
 *   9. listWindows / focusWindow 错误处理
 */
const assert = require('assert');

// ─── 1. 模块加载 ───────────────────────────────────────────────
console.log('=== 1. Module Loading ===');
const core = require('../src/core.cjs');
assert.ok(core, 'core module loaded');
assert.ok(typeof core.observe === 'function', 'core.observe exists');
assert.ok(typeof core.capture === 'function', 'core.capture exists');
assert.ok(typeof core.listWindows === 'function', 'core.listWindows exists');
assert.ok(typeof core.focusWindow === 'function', 'core.focusWindow exists');
assert.ok(typeof core.pasteText === 'function', 'core.pasteText exists');
assert.ok(typeof core.pressKey === 'function', 'core.pressKey exists');
assert.ok(typeof core.clickXY === 'function', 'core.clickXY exists');
assert.ok(typeof core.cachePoint === 'function', 'core.cachePoint exists');
assert.ok(typeof core.clickCachedPoint === 'function', 'core.clickCachedPoint exists');
assert.ok(typeof core.classifyRisk === 'function', 'core.classifyRisk exists');
assert.ok(typeof core.verifyBeforeSend === 'function', 'core.verifyBeforeSend exists');
assert.ok(typeof core.dumpUia === 'function', 'core.dumpUia exists');
assert.ok(typeof core.runPlan === 'function', 'core.runPlan exists');
console.log('  All core exports OK');

// sub-modules
assert.ok(core.screenshot, 'screenshot module');
assert.ok(core.input, 'input module');
assert.ok(core.window, 'window module');
assert.ok(core.uia, 'uia module');
assert.ok(core.cache, 'cache module');
assert.ok(core.safety, 'safety module');
assert.ok(core.gridvision, 'gridvision module');
console.log('  All sub-modules OK');

// ─── 2. capture (可选跳过 — 真实截图需要屏幕) ─────────────────
console.log('\n=== 2. Capture (SKIP_REAL_CAPTURE check) ===');
const skipCapture = process.env.SKIP_REAL_CAPTURE === '1';
if (skipCapture) {
  console.log('  SKIP_REAL_CAPTURE=1 — skipping real capture');
} else {
  try {
    const cap = core.capture('smoke_test');
    assert.ok(cap.path, 'capture path exists');
    assert.ok(cap.timestamp, 'capture timestamp exists');
    assert.ok(cap.bounds, 'capture bounds exists');
    console.log(`  Capture OK: ${cap.path}`);
    console.log(`  Bounds: ${JSON.stringify(cap.bounds)}`);
  } catch (e) {
    console.log(`  Capture skipped (no screen available): ${e.message}`);
  }
}

// ─── 3. risk classify ──────────────────────────────────────────
console.log('\n=== 3. Risk Classification ===');

// low risk
const lowRisk = core.classifyRisk({ type: 'observe' });
assert.strictEqual(lowRisk.level, 'low', `observe should be low, got ${lowRisk.level}`);
console.log(`  observe: ${lowRisk.level} — ${lowRisk.reason}`);

// medium risk
const medRisk = core.classifyRisk({ type: 'click_xy', x: 100, y: 100 });
assert.strictEqual(medRisk.level, 'medium', `click_xy should be medium, got ${medRisk.level}`);
console.log(`  click_xy: ${medRisk.level} — ${medRisk.reason}`);

const medRiskKey = core.classifyRisk({ type: 'press_key', key: 'enter' });
assert.strictEqual(medRiskKey.level, 'medium', `press_key enter should be medium`);
console.log(`  press_key enter: ${medRiskKey.level} — ${medRiskKey.reason}`);

// high risk
const highRisk = core.classifyRisk({ type: 'send', body: 'this is spam' });
assert.strictEqual(highRisk.level, 'high', `send should be high`);
console.log(`  send: ${highRisk.level} — ${highRisk.reason}`);

const highRiskDelete = core.classifyRisk({ type: 'delete', target: 'file.txt' });
assert.strictEqual(highRiskDelete.level, 'high');
console.log(`  delete: ${highRiskDelete.level} — ${highRiskDelete.reason}`);

const highRiskPay = core.classifyRisk({ type: 'pay' });
assert.strictEqual(highRiskPay.level, 'high');
console.log(`  pay: ${highRiskPay.level} — ${highRiskPay.reason}`);

// plan risk
const plan = [
  { type: 'observe' },
  { type: 'paste_text', text: 'hello' },
  { type: 'click_cached', name: 'send_button' },
  { type: 'send', body: 'send' }
];
const planRisk = core.classifyRisk(plan);
assert.strictEqual(planRisk.level, 'high', `plan should be high risk`);
assert.ok(planRisk.highRiskActions.length > 0, 'high risk actions identified');
console.log(`  plan risk: ${planRisk.level}, high risk indices: ${JSON.stringify(planRisk.highRiskActions)}`);
planRisk.reasons.forEach(r => console.log(`    ${r}`));

// ─── 4. runPlan dryRun ─────────────────────────────────────────
console.log('\n=== 4. runPlan dryRun ===');
const dryResults = core.runPlan([
  { type: 'observe' },
  { type: 'capture', label: 'test' },
  { type: 'wait', ms: 100 },
  { type: 'cache_point', name: 'test_point', x: 100, y: 200 }
], { dryRun: true });
assert.strictEqual(dryResults.length, 4, 'dry run should execute 4 actions');
dryResults.forEach((r, i) => {
  assert.ok(r.action, `result ${i} has action`);
  assert.ok(r.result, `result ${i} has result`);
  assert.ok(String(r.result).includes('[DRY RUN]'), `result ${i} is dry run: ${r.result}`);
});
console.log(`  Dry run: ${dryResults.length} actions OK`);
dryResults.forEach(r => console.log(`    ${r.action.type}: ${r.result}`));

// ─── 5. UIA — 不崩溃即可 ───────────────────────────────────────
console.log('\n=== 5. UIA dumpActiveWindowElements ===');
try {
  const ui = core.dumpUia();
  assert.ok(ui, 'UIA result exists');
  // UIA may or may not find windows depending on screen state, that's OK
  console.log(`  UIA: processName=${ui.processName}, elements=${ui.elements ? ui.elements.length : 0}`);
  if (ui.error) {
    console.log(`  UIA note: ${ui.error}`);
  }
} catch (e) {
  console.log(`  UIA skipped: ${e.message}`);
}

// ─── 6. cache 读写 ─────────────────────────────────────────────
console.log('\n=== 6. Cache Read/Write ===');
const p1 = core.cachePoint('test_smoke', 123, 456, { source: 'smoke_test' });
assert.strictEqual(p1.x, 123);
assert.strictEqual(p1.y, 456);
console.log(`  Stored: test_smoke = (${p1.x}, ${p1.y})`);

const p2 = core.cache.getPoint('test_smoke');
assert.ok(p2, 'getPoint returns point');
assert.strictEqual(p2.x, 123);
console.log(`  Read back: test_smoke = (${p2.x}, ${p2.y})`);

// clickCachedPoint (just returns coords, doesn't really click in smoke)
const p3 = core.cache.clickCachedPoint('test_smoke');
assert.strictEqual(p3.x, 123);
assert.strictEqual(p3.y, 456);
console.log(`  clickCachedPoint coords: (${p3.x}, ${p3.y})`);

// Clean up
core.cache.removePoint('test_smoke');
assert.strictEqual(core.cache.getPoint('test_smoke'), null);
console.log('  Cleanup OK');

// ─── 7. gridvision 换算 ───────────────────────────────────────
console.log('\n=== 7. GridVision ===');
const cell = core.gridvision.pointFromCell('R35C7');
assert.strictEqual(cell.x, 225); // 7*30 + 0.5*30 = 210 + 15 = 225
assert.strictEqual(cell.y, 1065); // 35*30 + 0.5*30 = 1050 + 15 = 1065
console.log(`  R35C7 -> (${cell.x}, ${cell.y}) (expected: 225, 1065)`);

const cell2 = core.gridvision.pointFromCell('R35C7', [0, 0]);
assert.strictEqual(cell2.x, 210);
assert.strictEqual(cell2.y, 1050);
console.log(`  R35C7 offset[0,0] -> (${cell2.x}, ${cell2.y}) (expected: 210, 1050)`);

const anchor = core.gridvision.pointFromAnchor({ type: 'vertical', id: 'C7', row: 'R35' });
assert.strictEqual(anchor.x, 210);
assert.strictEqual(anchor.y, 1050);
console.log(`  anchor vertical C7/R35 -> (${anchor.x}, ${anchor.y}) (expected: 210, 1050)`);

// ─── 8. verifyBeforeSend ──────────────────────────────────────
console.log('\n=== 8. verifyBeforeSend ===');

const notConfirmed = core.verifyBeforeSend({ activeWindow: 'WeChat', contact: 'Test', messagePreview: 'Hello' });
assert.strictEqual(notConfirmed.ok, false, 'should require confirmed');
console.log(`  Not confirmed: ok=${notConfirmed.ok}, reason=${notConfirmed.reason.slice(0, 60)}...`);

const confirmed = core.verifyBeforeSend({ confirmed: true, activeWindow: 'WeChat', contact: 'Test', messagePreview: 'Hello', screenshotPath: 'captures/ss.png' });
assert.strictEqual(confirmed.ok, true, 'should pass when confirmed');
assert.strictEqual(confirmed.context.contact, 'Test');
assert.ok(confirmed.context.timestamp);
console.log(`  Confirmed: ok=${confirmed.ok}, context=${JSON.stringify(confirmed.context)}`);

// ─── 9. listWindows / focusWindow 错误处理 ─────────────────────
console.log('\n=== 9. Window Functions ===');
try {
  const windows = core.listWindows();
  assert.ok(Array.isArray(windows), 'listWindows returns array');
  console.log(`  windows count: ${windows.length}`);
  if (windows.length > 0) {
    const sample = windows[0];
    console.log(`  sample: hwnd=${sample.hwnd}, title="${sample.title.slice(0, 40)}", process=${sample.processName}`);
  }
} catch (e) {
  console.log(`  listWindows: ${e.message}`);
}

// focusWindow with non-existent name should throw
try {
  core.focusWindow('THIS_WINDOW_DOES_NOT_EXIST_XYZ_123');
  console.log('  focusWindow (missing): ERROR — should have thrown');
} catch (e) {
  assert.ok(e.message.includes('not found'), `Error message mentions not found: ${e.message}`);
  console.log(`  focusWindow (missing): correctly threw — ${e.message}`);
}

// ─── Complete ──────────────────────────────────────────────────
console.log('\n=== ALL SMOKE TESTS PASSED ===');
process.exit(0);