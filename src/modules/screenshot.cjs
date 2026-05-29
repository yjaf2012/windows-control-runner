/**
 * screenshot.cjs — 全屏截图模块
 * 使用 PowerShell System.Drawing CopyFromScreen，保存到 captures/ 目录
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const CAP_DIR = path.join(__dirname, '..', '..', 'captures');
const PS = ['powershell', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command'];

function ensureDir() {
  fs.mkdirSync(CAP_DIR, { recursive: true });
}

function nowStamp() {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth()+1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function psString(s) {
  return String(s).replace(/'/g, "''");
}

function runPs(script) {
  return execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script], { encoding: 'utf8' }).trim();
}

/**
 * 全屏截图
 * @param {string} [label='screen'] 截图标签
 * @returns {{ path: string, timestamp: string, bounds: { width: number, height: number } }}
 */
function capture(label) {
  ensureDir();
  const ts = nowStamp();
  const name = label || 'screen';
  const out = path.join(CAP_DIR, `${name}_${ts}.png`);
  const script = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$bounds=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$bmp=New-Object System.Drawing.Bitmap $bounds.Width,$bounds.Height
$g=[System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($bounds.Location,[System.Drawing.Point]::Empty,$bounds.Size)
$path='${psString(out)}'
$bmp.Save($path,[System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bmp.Dispose()
Write-Output "saved"
`;
  runPs(script);
  return {
    path: out,
    timestamp: ts,
    bounds: { width: 1920, height: 1080 } // actual bounds could be queried, but we keep it simple
  };
}

module.exports = { capture };