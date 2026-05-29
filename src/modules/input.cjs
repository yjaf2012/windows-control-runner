/**
 * input.cjs — 输入操作模块
 * pasteText: 剪贴板 + 硬件级 Ctrl+V
 * pressKey: 按键（Enter/Esc/Tab/Ctrl+A 等）
 * clickXY: SetCursorPos + mouse_event
 */
const { execFileSync } = require('child_process');

function runPs(script) {
  return execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script], { encoding: 'utf8' }).trim();
}

function psString(s) {
  return String(s).replace(/'/g, "''");
}

/**
 * 粘贴文本 — 剪贴板 + 硬件级 Ctrl+V
 * 使用 keybd_event 模拟 Ctrl+V 而不是 SendKeys
 * @param {string} text
 * @returns {string} result
 */
function pasteText(text) {
  const script = `
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.Clipboard]::SetText('${psString(text)}')
Start-Sleep -Milliseconds 80
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class HWPaste {
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  public const uint KEYEVENTF_KEYUP = 0x0002;
  public const byte VK_CONTROL = 0x11;
  public const byte VK_V = 0x56;
  public static void CtrlV() {
    keybd_event(VK_CONTROL, 0, 0, UIntPtr.Zero);
    keybd_event(VK_V, 0, 0, UIntPtr.Zero);
    keybd_event(VK_V, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
    keybd_event(VK_CONTROL, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
  }
}
'@
[HWPaste]::CtrlV()
Write-Output "pasted length ${String('${psString(text)}').length}"
`;
  return runPs(script);
}

/**
 * 按键 — 使用 keybd_event 硬件级按键
 * 支持的键名: enter, esc, escape, tab, backspace, delete, ctrl+a, alt+tab, shift+tab
 * 注意：Enter 不默认用于发送；仅用于对话框确认、换行等常规场景。
 * @param {string|string[]} key
 * @returns {string}
 */
function pressKey(key) {
  const vkMap = {
    enter: 0x0D, return: 0x0D,
    esc: 0x1B, escape: 0x1B,
    tab: 0x09,
    backspace: 0x08,
    delete: 0x2E, del: 0x2E,
    home: 0x24, end: 0x23,
    up: 0x26, down: 0x28, left: 0x25, right: 0x27,
    space: 0x20,
    f1: 0x70, f2: 0x71, f3: 0x72, f4: 0x73, f5: 0x74
  };
  const modMap = { ctrl: 0x11, alt: 0x12, shift: 0x10, win: 0x5B };

  function vkOf(name) {
    const n = String(name).toLowerCase();
    if (vkMap[n]) return vkMap[n];
    if (/^[a-z0-9]$/i.test(n)) return n.toUpperCase().charCodeAt(0);
    if (/^f(\d+)$/.test(n)) return 0x6F + parseInt(RegExp.$1);
    return 0;
  }

  let script;
  if (Array.isArray(key)) {
    const mod = modMap[String(key[0]).toLowerCase()];
    const target = vkOf(key[1]);
    if (!mod || !target) throw new Error(`Unsupported key combo: ${key.join('+')}`);
    script = `
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class HWCombo {
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  public const uint KEYUP = 0x0002;
  public static void Combo(byte mod, byte key) {
    keybd_event(mod, 0, 0, UIntPtr.Zero);
    keybd_event(key, 0, 0, UIntPtr.Zero);
    keybd_event(key, 0, KEYUP, UIntPtr.Zero);
    keybd_event(mod, 0, KEYUP, UIntPtr.Zero);
  }
}
'@
[HWCombo]::Combo(${mod},${target})
Write-Output "combo ${String(key[0]).toLowerCase()}+${String(key[1]).toLowerCase()}"
`;
  } else {
    const vk = vkOf(key);
    if (!vk) throw new Error(`Unsupported key: ${key}`);
    script = `
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class HWKey {
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  public const uint KEYUP = 0x0002;
  public static void Press(byte vk) {
    keybd_event(vk, 0, 0, UIntPtr.Zero);
    keybd_event(vk, 0, KEYUP, UIntPtr.Zero);
  }
}
'@
[HWKey]::Press(${vk})
Write-Output "pressed ${String(key).toLowerCase()}"
`;
  }
  return runPs(script);
}

/**
 * 点击屏幕坐标 — SetCursorPos + mouse_event
 * @param {number} x
 * @param {number} y
 * @returns {string}
 */
function clickXY(x, y) {
  const script = `
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class HWClick {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo);
  public const uint LEFTDOWN = 0x0002;
  public const uint LEFTUP = 0x0004;
  public static void Click(int x, int y) {
    SetCursorPos(x, y);
    System.Threading.Thread.Sleep(70);
    mouse_event(LEFTDOWN, 0, 0, 0, UIntPtr.Zero);
    System.Threading.Thread.Sleep(55);
    mouse_event(LEFTUP, 0, 0, 0, UIntPtr.Zero);
  }
}
'@
[HWClick]::Click(${Math.round(x)}, ${Math.round(y)})
Write-Output "clicked ${Math.round(x)},${Math.round(y)}"
`;
  return runPs(script);
}

module.exports = { pasteText, pressKey, clickXY };