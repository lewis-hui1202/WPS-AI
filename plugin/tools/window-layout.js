'use strict';
const { execFile } = require('child_process');
const path = require('path');

function localOrigin(origin) {
  if (origin === undefined) return true;
  try {
    const u = new URL(origin);
    return u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname) && u.origin === origin;
  } catch { return false; }
}
function selectWindow(windows, request) {
  const candidates = windows.filter(w => w.title === '文小舟' && /^(wps|et|wpp|wpspdf)$/i.test(w.process));
  const foreground = candidates.filter(w => w.foreground);
  if (foreground.length === 1) return foreground[0];
  if (candidates.length === 1) return candidates[0];
  if (!candidates.length) throw Error('window_not_found');
  const ranked = candidates.map(w => ({ w, distance: Math.hypot(w.bounds.left - request.screenX, w.bounds.top - request.screenY) })).sort((a, b) => a.distance - b.distance);
  // Screen coordinates from DPI-unaware WebViews are only a hint: fail closed
  // when multiple dialogs are comparably close, rather than choosing enumeration order.
  if (ranked[1].distance - ranked[0].distance < 32) throw Error('ambiguous_window');
  return ranked[0].w;
}
const nativeScript = String.raw`
$ErrorActionPreference = 'Stop'
$OutputEncoding = [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding
$data = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($env:WPS_WINDOW_LAYOUT_DATA)) | ConvertFrom-Json
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public class WpsLayoutNative {
 public delegate bool EnumProc(IntPtr h, IntPtr l);
 [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
 [StructLayout(LayoutKind.Sequential)] public struct MONITORINFO { public int cbSize; public RECT rcMonitor, rcWork; public uint dwFlags; }
 [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc p, IntPtr l);
 [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
 [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
 [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] public static extern IntPtr MonitorFromWindow(IntPtr h, uint flags);
 [DllImport("user32.dll")] public static extern bool GetMonitorInfo(IntPtr h, ref MONITORINFO i);
 [DllImport("user32.dll", SetLastError=true)] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int height, uint flags);
 [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
}
'@
try { $null = [WpsLayoutNative]::SetThreadDpiAwarenessContext([IntPtr](-4)) } catch {}
function Read-Window([IntPtr]$h) {
 $title = New-Object Text.StringBuilder 512
 $null = [WpsLayoutNative]::GetWindowText($h, $title, 512)
 if ($title.ToString() -cne ([string][char]0x6587 + [char]0x5c0f + [char]0x821f) -or -not [WpsLayoutNative]::IsWindowVisible($h)) { return $null }
 [uint32]$processId = 0
 $null = [WpsLayoutNative]::GetWindowThreadProcessId($h, [ref]$processId)
 try { $process = Get-Process -Id $processId -ErrorAction Stop } catch { return $null }
 if ($process.ProcessName -notmatch '^(wps|et|wpp|wpspdf)$') { return $null }
 $r = New-Object WpsLayoutNative+RECT
 if (-not [WpsLayoutNative]::GetWindowRect($h, [ref]$r)) { return $null }
 $m = New-Object WpsLayoutNative+MONITORINFO
 $m.cbSize = [Runtime.InteropServices.Marshal]::SizeOf($m)
 if (-not [WpsLayoutNative]::GetMonitorInfo([WpsLayoutNative]::MonitorFromWindow($h, 2), [ref]$m)) { return $null }
 return @{ handle=$h.ToInt64().ToString(); title=$title.ToString(); process=$process.ProcessName; pid=$processId; foreground=($h -eq [WpsLayoutNative]::GetForegroundWindow()); bounds=@{left=$r.Left;top=$r.Top;width=($r.Right-$r.Left);height=($r.Bottom-$r.Top)}; work=@{left=$m.rcWork.Left;top=$m.rcWork.Top;width=($m.rcWork.Right-$m.rcWork.Left);height=($m.rcWork.Bottom-$m.rcWork.Top)} }
}
try {
 if ($data.action -eq 'enumerate') {
  $items = New-Object 'System.Collections.Generic.List[object]'
  $callback = [WpsLayoutNative+EnumProc]{ param($h,$l) $w = Read-Window $h; if ($null -ne $w) { $items.Add($w) }; return $true }
  $null = [WpsLayoutNative]::EnumWindows($callback, [IntPtr]::Zero)
  ConvertTo-Json -InputObject @($items.ToArray()) -Depth 6 -Compress
 } else {
  $h = [IntPtr]([long]$data.handle)
  $w = Read-Window $h
  if ($null -eq $w -or ($data.pid -and $w.pid -ne $data.pid)) { throw 'window_not_found_or_changed' }
  $b = $data.bounds
  # SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOOWNERZORDER: never activate or reorder.
  if (-not [WpsLayoutNative]::SetWindowPos($h,[IntPtr]::Zero,$b.left,$b.top,$b.width,$b.height,532)) { throw 'SetWindowPos_failed' }
  $after = Read-Window $h
  if ($null -eq $after) { throw 'window_disappeared' }
  @{ok=$true;bounds=$after.bounds} | ConvertTo-Json -Depth 5 -Compress
 }
} catch { @{ok=$false;error=$_.Exception.Message} | ConvertTo-Json -Compress }
`;
function runNative(data) {
  return new Promise((resolve, reject) => {
    const exe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    execFile(exe, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(nativeScript, 'utf16le').toString('base64')], {
      windowsHide: true, timeout: 12000, maxBuffer: 1024 * 1024,
      env: { ...process.env, WPS_WINDOW_LAYOUT_DATA: Buffer.from(JSON.stringify(data)).toString('base64') }
    }, (error, stdout) => {
      if (error) return reject(Error(error.killed ? 'native_timeout' : 'native_execution_failed'));
      try { resolve(JSON.parse(stdout.replace(/^\uFEFF/, '').trim())); } catch { reject(Error('invalid_native_response')); }
    });
  });
}
const number = (v, min, max) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
function validBounds(b) {
  return b && ['left', 'top', 'width', 'height'].every(k => Number.isInteger(b[k])) && number(b.left, -100000, 100000) && number(b.top, -100000, 100000) && number(b.width, 1, 100000) && number(b.height, 1, 100000);
}
// Stateless: owner identifies the requesting page but is not a server-side lease.
// Persist the first successful {handle, previous} in that page until restore.
// width/height are CSS pixels; optional left/top and all returned bounds are
// native desktop pixels. Restore never scales or clamps the saved rectangle.
function createWindowLayout({ platform = process.platform, runner = runNative } = {}) {
  return async request => {
    if (platform !== 'win32') return { ok: false, unsupported: true, error: 'unsupported_platform' };
    try {
      const r = request;
      if (!r || typeof r.owner !== 'string' || !r.owner.trim() || r.owner.length > 256) throw Error('invalid_owner');
      if (r.action === 'restore') {
        if (typeof r.handle !== 'string' || !/^[1-9][0-9]{0,18}$/.test(r.handle) || !validBounds(r.bounds)) throw Error('invalid_restore');
        const result = await runner({ action: 'restore', handle: r.handle, bounds: r.bounds });
        return { ...result, handle: r.handle };
      }
      if (r.action !== 'expand' || !number(r.width, 1, 20000) || !number(r.height, 1, 20000) || !number(r.viewportWidth, 1, 20000) || !number(r.viewportHeight, 1, 20000) || !number(r.screenX, -100000, 100000) || !number(r.screenY, -100000, 100000) || (r.devicePixelRatio !== undefined && !number(r.devicePixelRatio, 0.5, 8)) || ['left', 'top'].some(k => r[k] !== undefined && !number(r[k], -100000, 100000))) throw Error('invalid_expand');
      const windows = await runner({ action: 'enumerate' });
      if (!Array.isArray(windows)) throw Error(windows.error || 'invalid_enumeration');
      const w = selectWindow(windows, r);
      const ratio = w.bounds.width / r.viewportWidth;
      const scale = ratio >= 0.75 && ratio <= 4 ? ratio : (r.devicePixelRatio || 1);
      const work = w.work;
      const width = Math.min(work.width, Math.max(w.bounds.width, Math.round(r.width * scale)));
      const height = Math.min(work.height, Math.max(w.bounds.height, Math.round(r.height * scale)));
      const bounds = { left: Math.max(work.left, Math.min(Math.round(r.left === undefined ? w.bounds.left : r.left), work.left + work.width - width)), top: Math.max(work.top, Math.min(Math.round(r.top === undefined ? w.bounds.top : r.top), work.top + work.height - height)), width, height };
      const result = await runner({ action: 'expand', handle: w.handle, pid: w.pid, bounds });
      return { ...result, handle: w.handle, previous: w.bounds };
    } catch (e) { return { ok: false, error: e.message }; }
  };
}
module.exports = { createWindowLayout, selectWindow, localOrigin, runNative };
