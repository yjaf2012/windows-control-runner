const fs = require("fs");
const path = require("path");
const cdp = require("./edge_cdp.cjs");
const { runBrowserRecipe } = require("./browser_recipe_runner.cjs");

const ROOT = path.join(__dirname, "..");
const RUNS_DIR = path.join(ROOT, "runs");
const DEFAULT_SOURCE = "C:\\Users\\Administrator\\Desktop\\白底图片\\1698316696522371_1698316705469.png";
const DEFAULT_OUTPUT_DIR = "C:\\Users\\Administrator\\Desktop\\白底图片";
const DEFAULT_PROMPT = "请把我上传的图片处理成电商平台可用的白底商品图：纯白背景，主体清晰居中，保留商品真实形状和颜色，去除杂乱背景和阴影，适合淘宝/京东/拼多多商品主图。处理完成后请给出可下载的图片。";

function stamp() {
  const d = new Date();
  const p = n => String(n).padStart(2, "0");
  return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + "-" + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
}

async function runDoubaoWhiteBgTask(opts) {
  opts = opts || {};
  const sourcePath = opts.sourcePath || DEFAULT_SOURCE;
  const outputDir = opts.outputDir || DEFAULT_OUTPUT_DIR;
  const prompt = opts.prompt || DEFAULT_PROMPT;

  if (!fs.existsSync(sourcePath)) throw new Error("source not found: " + sourcePath);
  fs.mkdirSync(outputDir, { recursive: true });

    // Quick lightweight login check - just verify profile exists, no page navigation
  var profileCheck = fs.existsSync(cdp.EDGE_PROFILE_DIR + '/Default/Cookies');
  if (!profileCheck) {
    return { ok: false, stage: "profile", reason: "Edge persistent profile not found. Run browser-open-login first" };
  }
const runId = "doubao-recipe-" + stamp();
  const runDir = path.join(RUNS_DIR, runId);
  fs.mkdirSync(runDir, { recursive: true });

  // Build recipe inputs
  const recipePath = path.join(ROOT, "recipes", "doubao-white-bg.json");
  const inputs = {
    sourcePath,
    outputDir,
    downloadDir: path.join(runDir, "downloads"),
    prompt,
    confirmed: true
  };

  const result = await runBrowserRecipe(recipePath, inputs);

  // Post-process: find and copy downloaded/saved image
  let saved = null;
  let saveMode = "none";

  // Check for downloaded file
  const dlDir = path.join(runDir, "downloads");
  if (fs.existsSync(dlDir)) {
    const files = fs.readdirSync(dlDir);
    const imgFile = files.find(f => /\\.(png|jpg|jpeg|webp)$/i.test(f));
    if (imgFile) {
      const ext = path.extname(imgFile);
      const outPath = path.join(outputDir, "doubao-white-bg-" + stamp() + ext);
      fs.copyFileSync(path.join(dlDir, imgFile), outPath);
      saved = { path: outPath, bytes: fs.statSync(outPath).size };
      saveMode = "browser-download";
    }
  }

  // Fallback: save the last result image from final screenshot metadata
  // (the recipe already took a screenshot, user can also manually retrieve from runDir)
  if (!saved && result.targetScreenshot && result.targetScreenshot.path) {
    saved = { path: result.targetScreenshot.path, bytes: fs.statSync(result.targetScreenshot.path).size };
    saveMode = "screenshot-fallback";
  }

  const finalResult = { ok: !!saved, runId, runDir, sourcePath, outputDir, saved, saveMode, recipeResult: result };
  fs.writeFileSync(path.join(runDir, "result.json"), JSON.stringify(finalResult, null, 2), "utf8");
  return finalResult;
}

if (require.main === module) {
  const [sourcePath, outputDir] = process.argv.slice(2);
  runDoubaoWhiteBgTask({ sourcePath, outputDir }).then(r => {
    console.log(JSON.stringify(r, null, 2));
    process.exit(r.ok ? 0 : 2);
  }).catch(e => {
    console.error(e.stack || e.message || e);
    process.exit(1);
  });
}

module.exports = { runDoubaoWhiteBgTask };
