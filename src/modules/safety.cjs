/**
 * safety.cjs — 安全模块
 * classifyActionRisk / classifyPlanRisk: 风险分类
 * verifyBeforeSend: 发送前确认
 */

const HIGH_RISK_TYPES = new Set(['send', 'publish', 'pay', 'delete', 'pay_delete']);

function classifyActionRisk(action) {
  if (!action || !action.type) {
    return { level: 'low', reason: 'empty or unknown action' };
  }
  const type = String(action.type).toLowerCase();
  if (HIGH_RISK_TYPES.has(type)) {
    return { level: 'high', reason: `action type '${type}' is high risk` };
  }
  if (type === 'press_key' || type === 'hotkey') {
    const rawKey = action.key !== undefined ? action.key : (action.keys !== undefined ? action.keys : '');
    const key = Array.isArray(rawKey) ? rawKey.join('+').toLowerCase() : String(rawKey).toLowerCase();
    if (key.includes('enter') || key.includes('return')) {
      return { level: 'medium', reason: 'press_key/enter used — verify context before sending' };
    }
  }
  if (type === 'click_xy' || type === 'click_cached') {
    return { level: 'medium', reason: 'click action — verify target before execution' };
  }
  return { level: 'low', reason: 'safe action' };
}

function classifyPlanRisk(actions) {
  const reasons = [];
  const highRiskActions = [];
  let maxLevel = 'low';
  actions.forEach((a, i) => {
    const r = classifyActionRisk(a);
    if (r.level === 'high') {
      maxLevel = 'high';
      highRiskActions.push(i);
      reasons.push(`[${i}] ${r.reason}`);
    } else if (r.level === 'medium' && maxLevel !== 'high') {
      maxLevel = 'medium';
      reasons.push(`[${i}] ${r.reason}`);
    }
  });
  return { level: maxLevel, reasons, highRiskActions };
}

function verifyBeforeSend(ctx) {
  if (!ctx || !ctx.confirmed) {
    return {
      ok: false,
      reason: 'SEND NOT CONFIRMED — ctx.confirmed must be true. Provide activeWindow, contact, messagePreview, and screenshot for verification.',
      context: ctx || {}
    };
  }
  return {
    ok: true,
    reason: 'Send confirmed — ready to execute',
    context: {
      timestamp: new Date().toISOString(),
      activeWindow: ctx.activeWindow || 'unknown',
      contact: ctx.contact || 'unknown',
      messagePreview: ctx.messagePreview || 'unknown',
      screenshotPath: ctx.screenshotPath || null
    }
  };
}

module.exports = { classifyActionRisk, classifyPlanRisk, verifyBeforeSend };