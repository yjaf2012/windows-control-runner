const HIGH_RISK_TYPES = new Set([
  'pay', 'purchase', 'checkout', 'delete', 'remove', 'send', 'publish', 'post',
  'authorize', 'grant_permission', 'install', 'run_executable', 'submit_sensitive'
]);

const MEDIUM_RISK_TYPES = new Set([
  'submit', 'click', 'set_file_input', 'set_download_behavior', 'wait_for_file',
  'handle_dialog', 'human_handoff_if'
]);

const DANGEROUS_SELECTOR_WORDS = [
  'pay', 'purchase', 'buy', 'checkout', 'delete', 'remove', 'send', 'publish',
  'post', 'confirm', 'authorize', 'allow', 'grant', 'install', 'execute', 'run'
];

const SENSITIVE_FIELD_WORDS = [
  'password', 'passcode', 'otp', 'mfa', '2fa', 'token', 'secret', 'card',
  'cvv', 'ssn', 'identity', 'passport', 'bank', 'wallet'
];

const EXECUTABLE_EXTENSIONS = new Set(['.exe', '.msi', '.bat', '.cmd', '.ps1', '.vbs', '.js', '.jar', '.scr']);

function textOf(value) {
  return String(value || '').toLowerCase();
}

function hasAny(text, words) {
  const haystack = textOf(text);
  return words.some(word => haystack.includes(word));
}

function extensionOf(filePath) {
  const m = String(filePath || '').toLowerCase().match(/\.[a-z0-9]+$/);
  return m ? m[0] : '';
}

function classifyBrowserAction(action) {
  if (!action || !action.type) return { level: 'low', reason: 'empty action' };
  const type = textOf(action.type);
  const selector = textOf(action.selector || action.target || action.name || '');
  const value = textOf(action.value || action.text || action.filePath || action.url || '');

  if (HIGH_RISK_TYPES.has(type)) return { level: 'high', reason: `high risk action type: ${type}` };
  if (type === 'set_file_input' && EXECUTABLE_EXTENSIONS.has(extensionOf(action.filePath))) {
    return { level: 'high', reason: `executable upload blocked: ${extensionOf(action.filePath)}` };
  }
  if ((type === 'click' || type === 'submit') && hasAny(selector, DANGEROUS_SELECTOR_WORDS)) {
    return { level: 'high', reason: `dangerous selector/action target: ${selector}` };
  }
  if (type === 'set_value' && (hasAny(selector, SENSITIVE_FIELD_WORDS) || hasAny(value, SENSITIVE_FIELD_WORDS))) {
    return { level: 'high', reason: `sensitive field/value requires confirmation: ${selector}` };
  }
  if (type === 'navigate' && /^https?:\/\//.test(value) && !/^https?:\/\/(127\.0\.0\.1|localhost|www\.bing\.com|bing\.com)([:/]|$)/.test(value)) {
    return { level: 'medium', reason: `external navigation: ${value}` };
  }
  if (MEDIUM_RISK_TYPES.has(type)) return { level: 'medium', reason: `medium risk action type: ${type}` };
  return { level: 'low', reason: 'safe browser action' };
}

function classifyBrowserRecipe(recipe) {
  const actions = recipe.actions || [];
  const findings = actions.map((action, index) => ({ index, action, risk: classifyBrowserAction(action) }));
  const highRiskActions = findings.filter(f => f.risk.level === 'high');
  const mediumRiskActions = findings.filter(f => f.risk.level === 'medium');
  const level = highRiskActions.length ? 'high' : mediumRiskActions.length ? 'medium' : 'low';
  return {
    level,
    highRiskActions: highRiskActions.map(f => ({ index: f.index, reason: f.risk.reason, action: f.action })),
    mediumRiskActions: mediumRiskActions.map(f => ({ index: f.index, reason: f.risk.reason, action: f.action })),
    findings
  };
}

function assertBrowserRecipeAllowed(recipe, opts = {}) {
  const risk = classifyBrowserRecipe(recipe);
  if (risk.level === 'high' && !opts.confirmed) {
    const reason = risk.highRiskActions.map(a => `[${a.index}] ${a.reason}`).join('; ');
    const error = new Error(`BROWSER RECIPE BLOCKED: high risk action requires confirmed=true. ${reason}`);
    error.risk = risk;
    throw error;
  }
  return risk;
}

module.exports = { classifyBrowserAction, classifyBrowserRecipe, assertBrowserRecipeAllowed };