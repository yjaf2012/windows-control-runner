/**
 * uia.cjs — UI Automation 元素解析模块 (V2 Enhanced)
 *
 * dumpActiveWindowElements:   枚举前景窗口的 UIA 元素树，结构化返回
 * findElementByName(name,opts): 根据名称查找元素（不 Invoke）
 * invokeElementByName(name,opts): 根据名称查找并 Invoke 元素
 *
 * 设计原则：
 *   - 异常时不抛到顶层，返回 { ok: false, error: "..." }
 *   - 如果元素为 0，也要返回 ok 并说明原因
 *   - 不要盲目 Invoke；只在函数被显式调用时 Invoke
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
 * 生成 PowerShell 转义字符串（单引号安全）
 */
function psEscape(str) {
  if (typeof str !== 'string') return '';
  return String(str).replace(/'/g, "''");
}

/**
 * 解析前景窗口的 UIA 元素树（增强版）
 * @returns {{
 *   ok: boolean,
 *   hwnd: number,
 *   processName: string,
 *   title: string,
 *   elements: Array,
 *   error: string|null,
 *   diagnostics: object
 * }}
 */
function dumpActiveWindowElements() {
  const script = String.raw`
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$signature=@"
[DllImport("user32.dll")]
public static extern IntPtr GetForegroundWindow();
"@
$win32=Add-Type -MemberDefinition $signature -Name UIAUtils -Namespace UIA -PassThru
$hwnd=$win32::GetForegroundWindow()
$process=Get-Process | Where-Object { $_.MainWindowHandle -eq $hwnd } | Select-Object -First 1
$data=[ordered]@{
  ok=$true
  hwnd=[int64]$hwnd
  processName=if($process){$process.ProcessName}else{'Unknown'}
  title=if($process){$process.MainWindowTitle}else{'Unknown'}
  elements=@()
  error=$null
  diagnostics=[ordered]@{}
}
try {
  if($hwnd -eq [IntPtr]::Zero){
    $data.error = "GetForegroundWindow returned zero (no foreground window)"
    $data.ok = $false
  } elseif(-not $process){
    $data.error = "process not found for foreground window hwnd=$hwnd"
    $data.ok = $false
  } else {
    $root=[Windows.Automation.AutomationElement]::RootElement
    $condition=New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::ProcessIdProperty,$process.Id)
    $activeWindow=$root.FindFirst([Windows.Automation.TreeScope]::Children,$condition)
    if($activeWindow){
      $children=$activeWindow.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition)
      $count=0
      $offscreen=0
      $small=0
      $noname=0
      foreach($el in $children){
        $isOffscreen = $el.Current.IsOffscreen
        $name = $el.Current.Name
        $aid = $el.Current.AutomationId
        $type = $el.Current.ControlType.LocalizedControlType
        $br = $el.Current.BoundingRectangle
        if($isOffscreen){ $offscreen++; continue }
        if($name -eq '' -and $aid -eq ''){ $noname++; continue }
        if($br.Width -le 0 -or $br.Height -le 0){ $small++; continue }
        $data.elements += [ordered]@{
          name=$name
          id=$aid
          type=$type
          rect=[ordered]@{x=[int]$br.X; y=[int]$br.Y; w=[int]$br.Width; h=[int]$br.Height}
        }
        $count++
        if($count -ge 100){ break }
      }
      $data.diagnostics.totalChildren = $children.Count
      $data.diagnostics.filteredOffscreen = $offscreen
      $data.diagnostics.filteredNoNameNoId = $noname
      $data.diagnostics.filteredZeroSize = $small
      $data.diagnostics.returnedElements = $count
      if($count -eq 0){
        $data.diagnostics.reason = "all elements filtered out or empty tree"
      }
    } else {
      $data.error = "activeWindow not found via UIA processId=$($process.Id)"
      $data.ok = $false
    }
  }
} catch {
  $data.error = $_.Exception.Message
  $data.ok = $false
}
Write-Output ($data | ConvertTo-Json -Depth 8 -Compress)
`;
  const raw = runPs(script);
  const parsed = parseJson(raw);
  if (parsed === null) {
    return { ok: false, hwnd: 0, processName: 'Unknown', title: 'Unknown', elements: [], error: `parse error: ${raw.slice(0, 300)}`, diagnostics: {} };
  }
  return parsed;
}

/**
 * 根据名称查找 UIA 元素（不 Invoke）
 * @param {string} name — 元素名称（支持模糊匹配）
 * @param {{ exact?: boolean, controlType?: string }} [opts] — 选项
 * @returns {{
 *   ok: boolean,
 *   found: boolean,
 *   element: object|null,
 *   error: string|null
 * }}
 */
function findElementByName(name, opts) {
  const scene = dumpActiveWindowElements();
  if (!scene.ok) {
    return { ok: false, found: false, element: null, error: `UIA error: ${scene.error}` };
  }

  const options = opts || {};
  let candidates = scene.elements;

  // Filter by control type if specified
  if (options.controlType) {
    candidates = candidates.filter(el => String(el.type).toLowerCase().includes(options.controlType.toLowerCase()));
  }

  // Try exact match first (case-insensitive)
  let match = candidates.find(el => String(el.name).toLowerCase() === name.toLowerCase());

  // Then fuzzy match
  if (!match) {
    match = candidates.find(el => String(el.name).toLowerCase().includes(name.toLowerCase()));
  }

  // Then fuzzy on id
  if (!match) {
    match = candidates.find(el => String(el.id).toLowerCase().includes(name.toLowerCase()));
  }

  if (!match) {
    return { ok: true, found: false, element: null, error: `Element not found: "${name}" (${scene.elements.length} available elements)` };
  }

  return { ok: true, found: true, element: match, error: null };
}

/**
 * 通过元素名称查找并 Invoke
 * @param {string} name — 元素名称（支持模糊匹配）
 * @param {{ exact?: boolean, controlType?: string }} [opts] — 选项
 * @returns {{
 *   ok: boolean,
 *   invoked: boolean,
 *   element: object|null,
 *   error: string|null
 * }}
 */
function invokeElementByName(name, opts) {
  // First try to find the element and get its exact name for PowerShell lookup
  const findResult = findElementByName(name, opts);
  if (!findResult.found) {
    return { ok: true, invoked: false, element: null, error: `Element not found: "${name}"` };
  }

  const match = findResult.element;
  const escapedName = psEscape(match.name);
  const escapedId = psEscape(match.id);

  const script = String.raw`
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$result = [ordered]@{ invoked=$false; error=$null }
try {
  $root=[Windows.Automation.AutomationElement]::RootElement

  # Try exact name match first
  $condName = New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::NameProperty, '$escapedName')
  $el = $root.FindFirst([Windows.Automation.TreeScope]::Descendants, $condName)

  # Try automation ID if name didn't match
  if($el -eq $null -and '$escapedId' -ne ''){
    $condId = New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::AutomationIdProperty, '$escapedId')
    $el = $root.FindFirst([Windows.Automation.TreeScope]::Descendants, $condId)
  }

  if($el -eq $null){
    $result.error = "Element not found in UIA tree: '$escapedName'"
  } else {
    $pattern = $null
    if($el.TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern, [ref]$pattern)){
      $pattern.Invoke()
      $result.invoked = $true
    } else {
      $result.error = "No InvokePattern for element '$escapedName'"
    }
  }
} catch {
  $result.error = $_.Exception.Message
}
Write-Output ($result | ConvertTo-Json -Depth 3 -Compress)
`;
  try {
    const raw = runPs(script);
    const parsed = parseJson(raw);
    if (parsed === null) {
      return { ok: false, invoked: false, element: match, error: `parse error: ${raw.slice(0, 200)}` };
    }
    return { ok: true, invoked: parsed.invoked === true, element: match, error: parsed.error || null };
  } catch (e) {
    return { ok: false, invoked: false, element: match, error: e.message };
  }
}

module.exports = { dumpActiveWindowElements, findElementByName, invokeElementByName };