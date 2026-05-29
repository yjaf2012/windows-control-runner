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

function applyInputs(value, inputs) {
  if (typeof value !== 'string') return value;
  return value.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (_, key) => String(inputs[key] ?? ''));
}

function jsString(value) {
  return JSON.stringify(String(value));
}


async function runBrowserRecipe(recipePath, inputs, opts) {
  inputs = inputs || {};
  opts = opts || {};
  const recipe = JSON.parse(fs.readFileSync(recipePath, "utf8"));
  const safety = browserSafety.assertBrowserRecipeAllowed(recipe, { confirmed: opts.confirmed || inputs.confirmed === true });
  const runId = "recipe-" + (recipe.id || "browser") + "-" + stamp();
  const runDir = path.join(RUNS_DIR, runId);
  fs.mkdirSync(runDir, { recursive: true });

  const launch = await cdp.ensureEdgeCdp();
  const firstNav = (recipe.actions || []).find(a => a.type === "navigate" || a.type === "new_page" || a.type === "tab_new");
  const initialUrl = inputs.url || (firstNav ? applyInputs(firstNav.url || "about:blank", inputs) : "about:blank");
  const page = await cdp.newPage(launch.port, initialUrl);
  await cdp.navigate(page.cdp, initialUrl, 800);

  // state tracking for multi-tab
  let pages = { current: page, list: [page] };
  function setCurrent(p) { pages.current = p; }
  function newPageFor(url) { return cdp.newPage(launch.port, url || "about:blank"); }

  const results = [];
  try {
    for (const action of recipe.actions || []) {
      const type = action.type;
      const c = pages.current.cdp;
      const record = (r) => results.push({ action, result: r });

      if (type === "launch_edge_cdp" || type === "new_page") {
        record({ skipped: true });
        continue;
      }

      if (type === "navigate") {
        const url = action === firstNav && inputs.url ? inputs.url : applyInputs(action.url, inputs);
        await cdp.navigate(c, url, action.waitMs || 800);
        record({ url });
        continue;
      }

      if (type === "set_value") {
        const sel = applyInputs(action.selector, inputs);
        const val = applyInputs(action.value, inputs);
        const r = await cdp.evalJs(c, "(function(){var el=document.querySelector(" + jsString(sel) + ");if(!el)return {ok:false,reason:'not found'};el.value=" + jsString(val) + ";el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));return {ok:true,value:el.value};})()");
        record(r);
        continue;
      }

      if (type === "select") {
        const sel = applyInputs(action.selector, inputs);
        const val = applyInputs(action.value, inputs);
        const r = await cdp.evalJs(c, "(function(){var el=document.querySelector(" + jsString(sel) + ");if(!el)return{ok:false,reason:'not found'};el.value=" + jsString(val) + ";el.dispatchEvent(new Event('change',{bubbles:true}));return{ok:true,value:el.value};})()");
        record(r);
        continue;
      }

      if (type === "check") {
        const sel = applyInputs(action.selector, inputs);
        const r = await cdp.evalJs(c, "(function(){var el=document.querySelector(" + jsString(sel) + ");if(!el)return{ok:false,reason:'not found'};el.checked=true;el.dispatchEvent(new Event('change',{bubbles:true}));return{ok:true,checked:el.checked};})()");
        record(r);
        continue;
      }

      if (type === "set_file_input") {
        const sel = applyInputs(action.selector, inputs);
        const fp = applyInputs(action.filePath, inputs);
        await cdp.setFileInput(c, sel, fp);
        record({ ok: true, filePath: fp });
        continue;
      }

      if (type === "click" || type === "submit") {
        const sel = applyInputs(action.selector, inputs);
        const r = await cdp.evalJs(c, "(function(){var el=document.querySelector(" + jsString(sel) + ");if(!el)return{ok:false,reason:'not found'};" + (type === "submit" ? "el.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));return{ok:true,submitted:true}" : "el.click();return{ok:true}") + ";})()");
        await new Promise(res => setTimeout(res, action.waitMs || 250));
        record(r);
        continue;
      }

      if (type === "handle_dialog") {
        const ev = await c.waitForEvent("Page.javascriptDialogOpening", action.timeoutMs || 5000);
        await cdp.handleJavaScriptDialog(c, { accept: action.accept !== false, promptText: applyInputs(action.promptText || "", inputs) });
        record({ event: ev.params });
        continue;
      }

      if (type === "verify_dom") {
        const sel = applyInputs(action.selector, inputs);
        const r = await cdp.evalJs(c, "(function(){var el=document.querySelector(" + jsString(sel) + ");return{ok:!!el,text:el?el.textContent:''};})()");
        record(r);
        continue;
      }

      if (type === "observe") {
        const obs = core.observe();
        fs.writeFileSync(path.join(runDir, (action.saveAs || "observe") + ".json"), JSON.stringify(obs, null, 2), "utf8");
        record({ ok: true, screenshot: obs.screenshot });
        continue;
      }

      // *** NEW ACTIONS ***

      if (type === "wait_for_selector") {
        const sel = applyInputs(action.selector, inputs);
        const r = await cdp.waitForSelector(c, sel, action.timeoutMs || 12000, { visible: action.visible === true });
        record(r);
        continue;
      }

      if (type === "focus") {
        const sel = applyInputs(action.selector, inputs);
        const r = await cdp.focusElement(c, sel);
        record(r);
        continue;
      }

      if (type === "paste") {
        // Bring Edge to foreground, then use core.pasteText (hardware Ctrl+V)
        const sel = applyInputs(action.selector, inputs);
        if (sel) {
          const f = await cdp.focusElement(c, sel);
          if (!f.ok) { record(f); continue; }
        } else {
          await cdp.evalJs(c, "window.focus()", { awaitPromise: false });
        }
        await new Promise(res => setTimeout(res, 500));
        const val = applyInputs(action.value, inputs);
        try {
          core.pasteText(val);
          record({ ok: true, method: "pasteText", length: val.length });
        } catch (e) {
          record({ ok: false, error: e.message });
        }
        await new Promise(res => setTimeout(res, 1500));
        continue;
      }

      if (type === "scroll_to") {
        const sel = applyInputs(action.selector, inputs);
        const r = await cdp.scrollTo(c, sel);
        record(r);
        continue;
      }

      if (type === "wait_for_image") {
        const r = await cdp.waitForImage(c, action);
        record(r);
        continue;
      }

      if (type === "tab_new") {
        const url = applyInputs(action.url || "about:blank", inputs);
        const np = await newPageFor(url);
        setCurrent(np);
        pages.list.push(np);
        record({ ok: true, tabId: np.target.id, url });
        continue;
      }

      if (type === "tab_list") {
        const tabs = await cdp.listTabs(launch.port);
        record({ ok: true, tabs });
        continue;
      }

      if (type === "tab_switch") {
        const id = action.tabId || "";
        const idx = action.index;
        if (idx !== undefined && pages.list[idx]) {
          const target = pages.list[idx];
          await cdp.switchTab(launch.port, target.target.id);
          setCurrent(target);
          record({ ok: true, method: "index", index: idx, tabId: target.target.id });
        } else if (id) {
          await cdp.switchTab(launch.port, id);
          record({ ok: true, method: "id", tabId: id });
        } else {
          record({ ok: false, reason: "tab_switch requires tabId or index" });
        }
        continue;
      }

      if (type === "tab_close") {
        const id = action.tabId || pages.current.target.id;
        await cdp.closeTarget(launch.port, id);
        pages.list = pages.list.filter(p => p.target.id !== id);
        if (pages.current.target.id === id && pages.list.length > 0) {
          setCurrent(pages.list[pages.list.length - 1]);
        }
        record({ ok: true, closedId: id });
        continue;
      }

      if (type === "bring_to_front") {
        await cdp.evalJs(c, "window.focus()", { awaitPromise: false });
        await new Promise(res => setTimeout(res, 300));
        record({ ok: true });
        continue;
      }

      if (type === "sleep") {
        const ms = action.ms || 1000;
        await new Promise(res => setTimeout(res, ms));
        record({ ok: true, sleptMs: ms });
        continue;
      }

      if (type === "screenshot") {
        const outPath = path.join(runDir, action.saveAs || "screenshot-" + stamp() + ".png");
        const r = await cdp.capturePage(c, outPath);
        record(r);
        continue;
      }

      if (type === "eval") {
        const expr = applyInputs(action.expression, inputs);
        const r = await cdp.evalJs(c, expr, { awaitPromise: action.awaitPromise !== false });
        record({ ok: true, value: r });
        continue;
      }

      if (type === "set_download_behavior") {
        const dp = applyInputs(action.downloadDir || path.join(runDir, "downloads"), inputs);
        await cdp.setDownloadBehavior(launch.port, dp);
        record({ ok: true, downloadDir: dp });
        continue;
      }

      if (type === "wait_for_file") {
        const dp = applyInputs(action.downloadDir || path.join(runDir, "downloads"), inputs);
        const nameMatch = action.name || "";
        const pred = nameMatch ? function(f) { return path.basename(f).includes(nameMatch); } : function(f) { return true; };
        const r = await cdp.waitForFile(dp, pred, action.timeoutMs || 30000);
        record({ ok: true, path: r.path, bytes: r.bytes });
        continue;
      }

      record({ unsupported: true, type: type });
    }

    const state = await cdp.evalJs(pages.current.cdp, "(function(){return{url:location.href,title:document.title,bodyText:(document.body?document.body.innerText:'').slice(0,500)};})()");
    const targetScreenshot = await cdp.capturePage(pages.current.cdp, path.join(runDir, "target.png"));
    const result = { runId, runDir, safety, ok: results.every(r => !r.result || r.result.ok !== false), recipePath, recipeId: recipe.id, inputs, state, targetScreenshot, results };
    fs.writeFileSync(path.join(runDir, "result.json"), JSON.stringify(result, null, 2), "utf8");
    fs.writeFileSync(path.join(runDir, "result.md"), "# Browser Recipe Run " + runId + "\n\nOK: " + result.ok + "\n\nRecipe: " + recipePath + "\n\nTitle: " + state.title + "\n", "utf8");
    return result;
  } finally {
    for (const p of pages.list) {
      try { p.cdp.close(); } catch {}
      try { await Promise.race([cdp.closeTarget(launch.port, p.target.id), new Promise(res => setTimeout(res, 800))]); } catch {}
    }
  }
}

module.exports = { runBrowserRecipe };
