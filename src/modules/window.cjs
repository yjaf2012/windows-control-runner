/**
 * window.cjs — 窗口枚举与聚焦模块 (V2 Enhanced)
 *
 * listWindows:       稳定枚举可见窗口，含 rect/isMinimized
 * getForegroundWindow:获取当前前景窗口，含 rect
 * focusWindow:       聚焦窗口 (SetForegroundWindow + ShowWindow + BringWindowToTop)
 *
 * 健壮性：
 *   - 单窗口异常不导致整体失败
 *   - PowerShell JSON 单对象/空对象统一成数组
 *   - 无窗口时返回 []
 *   - PowerShell 输出强制 UTF-8
 */
const { execFileSync } = require('child_process');

function runPs(script) {
  return execFileSync('powershell', [
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command',
    `$OutputEncoding = [Console]::OutputEncoding = [Text.Encoding]::UTF8; ${script}`
  ], { encoding: 'utf8' }).trim();
}

function parseJson(raw) {
  if (!raw || raw.trim().length === 0) return null;
  try {
    return JSON.parse(raw.replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

/**
 * 枚举所有可见窗口
 * @returns {Array<{
 *   hwnd: number,
 *   title: string,
 *   processName: string,
 *   processId: number,
 *   rect: { x: number, y: number, w: number, h: number } | null,
 *   isVisible: boolean,
 *   isMinimized: boolean
 * }>}
 */
function listWindows() {
  const script = String.raw`
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public class WEnum {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [StructLayout(LayoutKind.Sequential)]
  public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
}
'@
$results = [System.Collections.ArrayList]::new()
$callback = [WEnum+EnumWindowsProc]{
  param($hWnd, $lParam)
  try {
    if([WEnum]::IsWindowVisible($hWnd)) {
      $len = [WEnum]::GetWindowTextLength($hWnd)
      if($len -gt 0){
        $sb = New-Object System.Text.StringBuilder ($len + 1)
        [WEnum]::GetWindowText($hWnd, $sb, $sb.Capacity) | Out-Null
        $title = $sb.ToString()
        $outPid = [UInt32]0
        [WEnum]::GetWindowThreadProcessId($hWnd, [ref]$outPid) | Out-Null
        $pid = [int]$outPid
        $pname = "Unknown"
        try { $pname = (Get-Process -Id $pid -ErrorAction Stop).ProcessName } catch { }
        $rect = New-Object WEnum+RECT
        $hasRect = [WEnum]::GetWindowRect($hWnd, [ref]$rect)
        $isMin = [WEnum]::IsIconic($hWnd)
        $results.Add([PSCustomObject]@{
          hwnd=[int64]$hWnd
          title=$title
          processName=$pname
          processId=$pid
          rect=$(if($hasRect){[PSCustomObject]@{x=$rect.Left;y=$rect.Top;w=$rect.Right-$rect.Left;h=$rect.Bottom-$rect.Top}}else{$null})
          isVisible=$true
          isMinimized=$isMin
        }) | Out-Null
      }
    }
  } catch { }
  return $true
}
[WEnum]::EnumWindows($callback, [IntPtr]::Zero)
if($results.Count -eq 0){ Write-Output '[]' } else { Write-Output ($results | ConvertTo-Json -Depth 5 -Compress) }
`;
  const raw = runPs(script);
  let parsed = parseJson(raw);
  // Handle single-object or null results — always return array
  if (parsed === null) {
    return [];
  }
  if (!Array.isArray(parsed)) {
    parsed = [parsed];
  }
  return parsed;
}

/**
 * 获取当前前景窗口
 * @returns {{
 *   hwnd: number,
 *   title: string,
 *   processName: string,
 *   processId: number,
 *   rect: { x: number, y: number, w: number, h: number } | null,
 *   isMinimized: boolean
 * } | { ok: false, error: string }}
 */
function getForegroundWindow() {
  const script = String.raw`
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public class WFore {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [StructLayout(LayoutKind.Sequential)]
  public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
}
'@
$hwnd = [WFore]::GetForegroundWindow()
if($hwnd -eq [IntPtr]::Zero){
  Write-Output '{"ok":false,"error":"no foreground window"}'
  exit
}
$outPid2 = [UInt32]0
[WFore]::GetWindowThreadProcessId($hwnd, [ref]$outPid2) | Out-Null
$title = ""
try {
  $len = [WFore]::GetWindowTextLength($hwnd)
  if($len -gt 0){
    $sb = New-Object System.Text.StringBuilder ($len + 1)
    [WFore]::GetWindowText($hwnd, $sb, $sb.Capacity) | Out-Null
    $title = $sb.ToString()
  }
} catch { }
$pname = "Unknown"
try { $pname = (Get-Process -Id $outPid2 -ErrorAction Stop).ProcessName } catch { }
$rectObj = $null
$rect = New-Object WFore+RECT
if([WFore]::GetWindowRect($hwnd, [ref]$rect)){
  $rectObj = [PSCustomObject]@{x=$rect.Left;y=$rect.Top;w=$rect.Right-$rect.Left;h=$rect.Bottom-$rect.Top}
}
$isMin = [WFore]::IsIconic($hwnd)
$result = [PSCustomObject]@{
  hwnd=[int64]$hwnd
  title=$title
  processName=$pname
  processId=[int]$outPid2
  rect=$rectObj
  isMinimized=$isMin
}
Write-Output ($result | ConvertTo-Json -Depth 5 -Compress)
`;
  const raw = runPs(script);
  const parsed = parseJson(raw);
  if (parsed === null) {
    return { ok: false, error: `parse error: ${raw.slice(0, 200)}` };
  }
  return parsed;
}

/**
 * 聚焦指定窗口
 * @param {string|number} nameOrPidOrHwnd — 窗口标题关键词、进程名、或 hwnd 数字
 * @returns {{ hwnd: number, title: string }}
 */
function focusWindow(nameOrPidOrHwnd) {
  const q = String(nameOrPidOrHwnd || '').trim();
  if (!q) {
    throw new Error('Window not found: empty query');
  }
  const qLower = q.toLowerCase();
  const windows = listWindows();

  let target = null;
  let source = 'listWindows';

  // Try exact hwnd match first
  const asNum = Number(q);
  if (!isNaN(asNum)) {
    target = windows.find(w => Number(w.hwnd) === asNum);
  }

  // Try title match
  if (!target) {
    target = windows.find(w => String(w.title || '').toLowerCase().includes(qLower));
  }

  // Then process name match
  if (!target) {
    target = windows.find(w => String(w.processName || '').toLowerCase().includes(qLower));
  }

  // Fallback 1: if the current foreground window already matches, accept it.
  if (!target) {
    const fg = getForegroundWindow();
    if (fg && !fg.ok) {
      // ignore and continue to process fallback
    } else if (fg && (
      String(fg.title || '').toLowerCase().includes(qLower) ||
      String(fg.processName || '').toLowerCase().includes(qLower) ||
      (!isNaN(asNum) && Number(fg.hwnd) === asNum)
    )) {
      target = fg;
      source = 'foreground';
    }
  }

  // Fallback 2: use Get-Process MainWindowHandle directly; listWindows can be empty in some host sessions.
  if (!target) {
    const escaped = q.replace(/'/g, "''");
    const raw = runPs(String.raw`
$matches = Get-Process | Where-Object {
  $_.MainWindowHandle -ne 0 -and (
    $_.ProcessName -like '*${escaped}*' -or $_.MainWindowTitle -like '*${escaped}*' -or [string]$_.Id -eq '${escaped}'
  )
} | Select-Object -First 1
if($matches){
  [PSCustomObject]@{
    hwnd=[int64]$matches.MainWindowHandle
    title=$matches.MainWindowTitle
    processName=$matches.ProcessName
    processId=[int]$matches.Id
    rect=$null
    isMinimized=$false
  } | ConvertTo-Json -Depth 4 -Compress
}
`);
    const parsed = parseJson(raw);
    if (parsed && parsed.hwnd) {
      target = parsed;
      source = 'processMainWindowHandle';
    }
  }

  if (!target) {
    throw new Error(`Window not found: ${nameOrPidOrHwnd}`);
  }

  const script = String.raw`
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class WFocus {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, System.Text.StringBuilder lpString, int nMaxCount);
}
'@
$h = [IntPtr]${target.hwnd}
[WFocus]::ShowWindow($h, 1) | Out-Null
Start-Sleep -Milliseconds 80
[WFocus]::SetForegroundWindow($h) | Out-Null
Start-Sleep -Milliseconds 80
[WFocus]::BringWindowToTop($h) | Out-Null
$len = [WFocus]::GetWindowTextLength($h)
$sb = New-Object System.Text.StringBuilder ($len + 1)
[WFocus]::GetWindowText($h, $sb, $sb.Capacity) | Out-Null
Write-Output "focused: $($sb.ToString())"
`;
  const result = runPs(script);
  return { hwnd: target.hwnd, title: target.title, processName: target.processName, source, result };
}

module.exports = { listWindows, getForegroundWindow, focusWindow };