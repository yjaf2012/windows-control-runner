#!/usr/bin/env node
const core = require('./core.cjs');
const edgeRunner = require('./edge_runner.cjs');
const browserRunner = require('./browser_runner.cjs');
const { runBrowserRecipe } = require('./browser_recipe_runner.cjs');
const { startFixtureServer } = require('./fixture_server.cjs');
const cdp = require('./edge_cdp.cjs');
const loginHelper = require('./login_helper.cjs');
const doubaoTask = require('./doubao_task.cjs');
const smartBrowser = require('./smart_browser.cjs');
const smartApp = require('./smart_app.cjs');
const llmAgent = require('./llm_agent.cjs');
const taskRunner = require('./task_runner.cjs');
const fs = require('fs');

function usage() {
  console.log(`Windows Control Runner CLI
Usage:
  node src/cli.cjs --help

Browser:
  node src/cli.cjs browser-search <keyword>          Edge CDP search + DOM verify
  node src/cli.cjs browser-form                      Edge CDP HTTP form submit
  node src/cli.cjs browser-upload                    Edge CDP HTTP file upload
  node src/cli.cjs browser-download                  Edge CDP/HTTP download verify
  node src/cli.cjs browser-dialog                    Edge JS dialog handling
  node src/cli.cjs browser-permission                Edge permission detection
  node src/cli.cjs browser-suite                     Edge browser suite
  node src/cli.cjs browser-recipe <recipe> [inputs] [--confirmed]  Replay browser recipe (supports all actions)
  node src/cli.cjs browser-open-login <url>        Open persistent Edge profile for login
  node src/cli.cjs doubao-login-check              Check Doubao login in persistent profile
  node src/cli.cjs doubao-white-bg [src] [outDir]  Upload image to Doubao and save white-bg result
  node src/cli.cjs tab-list                        List all open Edge tabs
  node src/cli.cjs tab-new <url>                   Open new Edge tab
  node src/cli.cjs tab-close [tabId]               Close tab (default: current)
  node src/cli.cjs tab-switch <index>              Switch to tab by index
  node src/cli.cjs browser-observe [url]           Smart observe browser page
  node src/cli.cjs browser-click-text <text>       Smart click visible text
  node src/cli.cjs browser-click-candidate <id>    Smart click observed candidate
  node src/cli.cjs browser-scroll-container [hint] Smart scroll best container
  node src/cli.cjs browser-wait-text <text>        Wait for visible page text
  node src/cli.cjs browser-smart <goal> [url]       Plan next smart browser actions
  node src/cli.cjs browser-agent <goal> [url] [--confirmed] Execute smart observe/act/verify loop
  node src/cli.cjs browser-llm-agent <goal> [url] [--steps N]  LLM-driven autonomous browser agent
  node src/cli.cjs task-run <goal> [url] [--confirmed] [--resume] [--run-dir <dir>] [--steps N]  Resilient task runner (retry+recovery)

App Smart Control:
  node src/cli.cjs app-observe                     Screenshot + UIA + element candidates
  node src/cli.cjs app-click-text <text>            Click UIA element by visible text
  node src/cli.cjs app-click-candidate <id>         Click by candidate ID from app-observe
  node src/cli.cjs app-type <text>                  Type text via hardware Ctrl+V
  node src/cli.cjs app-agent "goal"                 Smart app task: observe 鈫?decide 鈫?act 鈫?verify

Core:
  node src/cli.cjs observe
  node src/cli.cjs capture [label]
  node src/cli.cjs list-windows
  node src/cli.cjs focus-window <name>
  node src/cli.cjs click <x> <y>
  node src/cli.cjs paste <text>
  node src/cli.cjs press-key <key>
  node src/cli.cjs cache-set <name> <x> <y>
  node src/cli.cjs cache-get <name>
  node src/cli.cjs click-cache <name>
  node src/cli.cjs classify-risk <action.json>
  node src/cli.cjs verify-send <ctx.json>
  node src/cli.cjs plan <plan.json> [--dry-run]
  node src/cli.cjs dump-uia
  node src/cli.cjs grid-cell <cell> [offset] [step]
  node src/cli.cjs profiles
  node src/cli.cjs profile-match
  node src/cli.cjs resolve-target <appId> <target> [--json] [--click] [--confirmed]
`);
}

const [cmd, ...args] = process.argv.slice(2);

if (!cmd || cmd === '--help' || cmd === '-h') {
  usage();
  process.exit(0);
}

async function withFixture(fn) {
  const fixture = await startFixtureServer();
  try {
    return await fn(fixture);
  } finally {
    await fixture.close();
  }
}

async function main() {
  let out;
  switch (cmd) {
    
    case 'tab-list':
      out = await (async () => {
        const launch = await cdp.ensureEdgeCdp();
        const tabs = await cdp.listTabs(launch.port);
        if (tabs.length === 0) return { ok: false, reason: 'no tabs' };
        console.log('Open tabs (' + tabs.length + '):');
        tabs.forEach(t => console.log('  [' + t.index + '] ' + (t.title || '(no title)') + '  ' + t.url.slice(0, 120)));
        return { ok: true, count: tabs.length };
      })();
      break;
    case 'tab-new':
      out = await (async () => {
        const launch = await cdp.ensureEdgeCdp();
        const url = args[0] || 'about:blank';
        const page = await cdp.newTab(launch.port, url);
        await cdp.navigate(page.cdp, url, 800);
        return { ok: true, tabId: page.target.id, url };
      })();
      break;
    case 'tab-close':
      out = await (async () => {
        const launch = await cdp.ensureEdgeCdp();
        if (args[0]) {
          return await cdp.closeTarget(launch.port, args[0]);
        }
        const tabs = await cdp.listTabs(launch.port);
        if (tabs.length <= 1) return { ok: false, reason: 'only one tab, cannot close without tabId' };
        await cdp.closeTarget(launch.port, tabs[tabs.length - 1].id);
        return { ok: true, closed: 'last tab' };
      })();
      break;
    case 'tab-switch':
      out = await (async () => {
        const launch = await cdp.ensureEdgeCdp();
        const tabs = await cdp.listTabs(launch.port);
        const idx = parseInt(args[0], 10);
        if (isNaN(idx) || idx < 0 || idx >= tabs.length) return { ok: false, reason: 'invalid tab index' };
        await cdp.switchTab(launch.port, tabs[idx].id);
        return { ok: true, index: idx, title: tabs[idx].title };
      })();
      break;case 'browser-observe':
      out = await smartBrowser.observePage({ url: args[0] });
      break;
    case 'browser-click-text':
      if (!args[0]) throw new Error('Usage: browser-click-text <text>');
      out = await smartBrowser.clickText(args.join(' '));
      break;
    case 'browser-click-candidate':
      if (!args[0]) throw new Error('Usage: browser-click-candidate <candidateId>');
      out = await smartBrowser.clickCandidate(args[0]);
      break;
    case 'browser-scroll-container':
      out = await smartBrowser.scrollContainer(args.join(' ') || '');
      break;
    case 'browser-wait-text':
      if (!args[0]) throw new Error('Usage: browser-wait-text <text>');
      out = await smartBrowser.waitForText(args.join(' '));
      break;
    case 'browser-smart':
      if (!args[0]) throw new Error('Usage: browser-smart <goal> [url]');
      out = await smartBrowser.planSmartTask(args[0], { url: args[1] });
      break;
    case 'browser-agent':
      if (!args[0]) throw new Error('Usage: browser-agent <goal> [url]');
      out = await smartBrowser.runSmartTask(args[0], { url: args.find(a => a && !a.startsWith('--') && a !== args[0]), confirmed: args.includes('--confirmed') });
      break;
    case 'task-run': {
      if (!args[0]) throw new Error('Usage: task-run <goal> [url] [--confirmed] [--resume] [--steps N]');
      const trRunDirIdx = args.indexOf('--run-dir');
      const trRunDir = trRunDirIdx >= 0 ? args[trRunDirIdx + 1] : undefined;
      const trStepsIdx = args.indexOf('--steps');
      const trMaxSteps = trStepsIdx >= 0 ? Number(args[trStepsIdx + 1]) || 20 : 20;
      const trSkip = new Set(['--confirmed','--resume','--run-dir', trRunDir, '--steps', String(trMaxSteps)].filter(Boolean));
      const trGoalParts = args.filter(a => !trSkip.has(a) && !a.startsWith('http'));
      const trUrl = args.find(a => a && a.startsWith('http'));
      const trGoal = trGoalParts.join(' ');
      const { checkGoalMet: llmCheckGoalMet, chooseAction: llmChooseAction } = require('./llm_agent.cjs');
      out = await taskRunner.runTask(trGoal, {
        url: trUrl,
        confirmed: args.includes('--confirmed'),
        resume: args.includes('--resume'),
        runDir: trRunDir,
        maxSteps: trMaxSteps,
        checkGoalMet: llmCheckGoalMet,
        chooseAction: llmChooseAction,
        onStep: s => console.error('[step]', JSON.stringify(s)),
      });
      break;
    }
    case 'browser-llm-agent':
      if (!args[0]) throw new Error('Usage: browser-llm-agent <goal> [url] [--steps N]');
      (async () => {
        const stepsIdx = args.indexOf('--steps');
        const maxSteps = stepsIdx >= 0 ? Number(args[stepsIdx + 1]) || 15 : 15;
        const urlArg = args.find(a => a && a.startsWith('http'));
        const goalParts = args.filter(a => a !== urlArg && a !== '--steps' && a !== String(maxSteps));
        const goal = goalParts.join(' ');
        const result = await llmAgent.runLLMAgent(goal, { url: urlArg, maxSteps });
        console.log('\n=== LLM Agent Result ===');
        console.log('Status : ' + (result.ok ? 'SUCCESS' : 'FAILED'));
        console.log('Steps  : ' + result.steps);
        console.log('Page   : ' + (result.lastPage ? result.lastPage.title + ' | ' + result.lastPage.url : 'unknown'));
        if (result.final) console.log('Final  : ' + (result.final.summary || result.final.reason || ''));
        console.log('Run dir: ' + result.runDir);
      })().catch(e => { console.error(e); process.exit(1); });
      break;
    case 'browser-open-login':
      out = await loginHelper.openLogin(args[0] || 'https://www.doubao.com/chat/');
      break;
    case 'doubao-login-check':
      out = await loginHelper.checkDoubaoLogin();
      break;
    case 'doubao-white-bg':
      out = await doubaoTask.runDoubaoWhiteBgTask({ sourcePath: args[0], outputDir: args[1] });
      break;
    case 'browser-search':
      out = await browserRunner.edgeSearchCdp(args.join(' ') || 'Codex Windows browser control');
      break;
    case 'browser-form':
      out = await withFixture(f => browserRunner.edgeFormSubmit({ url: f.baseUrl + '/form' }));
      break;
    case 'browser-upload':
      out = await withFixture(f => browserRunner.edgeUploadFile({ url: f.baseUrl + '/upload' }));
      break;
    case 'browser-download':
      out = await withFixture(f => browserRunner.edgeDownloadFile({ url: f.baseUrl + '/download' }));
      break;
    case 'browser-dialog':
      out = await withFixture(f => browserRunner.edgeDialogFlow({ url: f.baseUrl + '/dialog' }));
      break;
    case 'browser-permission':
      out = await withFixture(f => browserRunner.edgePermissionDetect({ url: f.baseUrl + '/permission' }));
      break;
    case 'browser-suite':
      out = await browserRunner.runBrowserSuite();
      break;
    case 'browser-recipe': {
      if (!args[0]) throw new Error('Usage: browser-recipe <recipe.json> [inputs.json]');
      const recipeArgs = args.filter(a => a !== '--confirmed');
      const inputs = recipeArgs[1] ? JSON.parse(fs.readFileSync(recipeArgs[1], 'utf8')) : {};
      out = await runBrowserRecipe(recipeArgs[0], inputs, { confirmed: args.includes('--confirmed') });
      break;
    }
    case 'edge-search':
      if (!args[0]) throw new Error('Usage: edge-search <keyword>');
      out = edgeRunner.edgeSearch(args.join(' '));
      break;
    case 'observe':
      out = core.observe();
      break;
    case 'capture':
      out = core.capture(args[0] || 'screen');
      break;
    case 'list-windows':
      out = core.listWindows();
      break;
    case 'focus-window':
      if (!args[0]) throw new Error('Usage: focus-window <name>');
      out = core.focusWindow(args.join(' '));
      break;
    case 'click':
      if (!args[0] || !args[1]) throw new Error('Usage: click <x> <y>');
      out = core.clickXY(Number(args[0]), Number(args[1]));
      break;
    case 'paste':
      out = core.pasteText(args.join(' '));
      break;
    case 'press-key':
      if (!args[0]) throw new Error('Usage: press-key <key>');
      out = core.pressKey(args[0].includes('+') ? args[0].split('+') : args[0]);
      break;
    case 'cache-set':
      if (!args[0] || !args[1] || !args[2]) throw new Error('Usage: cache-set <name> <x> <y>');
      out = core.cachePoint(args[0], Number(args[1]), Number(args[2]));
      break;
    case 'cache-get':
      if (!args[0]) throw new Error('Usage: cache-get <name>');
      out = core.getPoint(args[0]);
      break;
    case 'click-cache':
      if (!args[0]) throw new Error('Usage: click-cache <name>');
      out = core.clickCachedPoint(args[0]);
      break;
    case 'classify-risk': {
      if (!args[0]) throw new Error('Usage: classify-risk <action.json>');
      const input = JSON.parse(fs.readFileSync(args[0], 'utf8'));
      out = Array.isArray(input) ? core.classifyRisk(input) : core.classifyRisk(input);
      break;
    }
    case 'verify-send': {
      if (!args[0]) throw new Error('Usage: verify-send <ctx.json>');
      const ctx = JSON.parse(fs.readFileSync(args[0], 'utf8'));
      out = core.verifyBeforeSend(ctx);
      break;
    }
    case 'plan': {
      if (!args[0]) throw new Error('Usage: plan <plan.json> [--dry-run]');
      const plan = JSON.parse(fs.readFileSync(args[0], 'utf8'));
      const opts = { dryRun: args.includes('--dry-run'), confirmed: args.includes('--confirmed') };
      out = core.runPlan(Array.isArray(plan) ? plan : plan.actions || plan, opts);
      break;
    }
    case 'dump-uia':
      out = core.dumpUia();
      break;
    case 'profiles': {
      const profiles = core.listProfiles();
      console.log(`Available profiles (${profiles.length}):`);
      profiles.forEach(p => console.log(`  ${p.appId}: ${p.displayName} (${p.file})`));
      break;
    }
    case 'profile-match': {
      const obs = core.observe();
      const match = core.matchProfile(obs);
      if (match.matched) {
        console.log(`Matched: ${match.appId} (score: ${match.score})`);
        match.reasons.forEach(r => console.log(`  reason: ${r}`));
      } else {
        console.log('No profile matched for current foreground window.');
        console.log(`  foreground: processName="${obs.uia.processName}", title="${obs.uia.title}"`);
      }
      break;
    }
    case 'resolve-target': {
      if (!args[0] || !args[1]) throw new Error('Usage: resolve-target <appId> <targetName> [--json] [--click] [--confirmed]');
      const appId = args[0];
      const targetName = args[1];
      const isJson = args.includes('--json');
      const doClick = args.includes('--click');
      const confirmed = args.includes('--confirmed');
      const obs = core.observe();
      const resolved = core.resolveTargetByName(appId, targetName, obs, { allowUiaFallback: true });
      if (!doClick) {
        if (isJson) out = resolved;
        else {
          console.log(`Resolve target: ${appId}.${targetName}`);
          console.log(`  resolved: ${resolved.resolved}`);
          console.log(`  method: ${resolved.method}`);
          console.log(`  risk: ${resolved.risk}`);
          console.log(`  confidence: ${resolved.confidence}`);
          console.log(`  reason: ${resolved.reason}`);
          if (resolved.point) console.log(`  point: (${resolved.point.x}, ${resolved.point.y}) from ${resolved.point.source}`);
          if (resolved.element) console.log(`  element: name="${resolved.element.name}", id="${resolved.element.id}", type="${resolved.element.type}"`);
        }
      } else {
        out = core.clickResolvedTarget(resolved, { confirmed });
      }
      break;
    }
    case 'grid-cell': {
      if (!args[0]) throw new Error('Usage: grid-cell <cell> [offset] [step]');
      const offset = args[1] ? args[1].split(',').map(Number) : undefined;
      const step = args[2] ? Number(args[2]) : undefined;
      out = core.gridvision.pointFromCell(args[0], offset, step);
      break;
    }
    case 'app-observe':
      (async () => {
        const result = await smartApp.observeApp({ maxText: args[0] ? Number(args[0]) : undefined });
        console.log(JSON.stringify(result, null, 2));
      })().catch(e => { console.error(e); process.exit(1); });
      break;
    case 'app-click-text':
      if (!args[0]) throw new Error('Usage: app-click-text <text>');
      (async () => {
        const result = await smartApp.clickAppText(args.join(' '));
        console.log(JSON.stringify(result, null, 2));
      })().catch(e => { console.error(e); process.exit(1); });
      break;
    case 'app-click-candidate':
      if (!args[0]) throw new Error('Usage: app-click-candidate <candidateId>');
      (async () => {
        const result = await smartApp.clickAppCandidate(args[0]);
        console.log(JSON.stringify(result, null, 2));
      })().catch(e => { console.error(e); process.exit(1); });
      break;
    case 'app-type':
      if (!args[0]) throw new Error('Usage: app-type <text>');
      (async () => {
        const result = await smartApp.typeAppText(args.join(' '));
        console.log(JSON.stringify(result, null, 2));
      })().catch(e => { console.error(e); process.exit(1); });
      break;
    case 'app-agent':
      if (!args[0]) throw new Error('Usage: app-agent "goal" [--steps N]');
      (async () => {
        const stepsArg = args.findIndex(a => a === '--steps');
        const maxSteps = stepsArg >= 0 ? Number(args[stepsArg + 1]) || 10 : 10;
        const goal = args.filter((_, i) => !['--steps', String(maxSteps)].includes(args[i])).join(' ');
        const result = await smartApp.runAppTask(goal, { maxSteps });
        console.log(`Goal: "${goal}"`);
        console.log(`Steps: ${result.totalSteps}`);
        console.log(`History:`);
        result.history.forEach((h, i) => {
          if (h.type === 'click') {
            console.log(`  [${i}] click "${h.name}" (${h.x},${h.y}) score=${h.score} 鈫?${h.result.ok ? 'OK' : 'FAIL: ' + h.result.error}`);
          } else {
            console.log(`  [${i}] ${h.type}: ${h.reason || h.title || ''}`);
          }
        });
      })().catch(e => { console.error(e); process.exit(1); });
      break;
    default:
      console.error(`Unknown command: ${cmd}`);
      usage();
      process.exit(1);
  }
  if (out !== undefined) console.log(typeof out === 'string' ? out : JSON.stringify(out, null, 2));
}

main().catch(e => {
  console.error(e.stack || e.message || e);
  process.exit(1);
});


