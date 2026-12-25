// Temporary. Finds out what Windows does with the tooltip of a tray icon.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";

import { Volume } from "../src/bells/soundPlayer.ts";
import { endEverything, startApp, visiblePage, waitFor } from "./smokeApp.ts";
import { commandFromPage } from "./smokeBridge.ts";
import { showTrayIcon } from "./windowsTray.ts";

const pictures = process.argv[process.argv.indexOf("--pictures") + 1] ?? NodeOS.tmpdir();
NodeFS.mkdirSync(pictures, { recursive: true });
const icons = NodePath.join(import.meta.dirname, "../build/tray");
const folder = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "probe-"));
const { PSModulePath: _path, ...env } = process.env;

const LIBRARY = String.raw`
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms, System.Drawing
Add-Type -ReferencedAssemblies System.Drawing, System.Windows.Forms -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
public static class P {
  public struct Rect { public int L, T, R, B; }
  public delegate bool Each(IntPtr w, IntPtr p);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each each, IntPtr p);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr w);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr w, out Rect r);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr w, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr w, StringBuilder s, int n);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr w, int a, out int v, int n);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, int x, int y, uint d, UIntPtr e);
  [DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, uint f, UIntPtr e);
  [DllImport("user32.dll")] static extern bool SystemParametersInfo(uint a, uint b, out int v, uint f);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  public static int Setting(uint a) { int v; return SystemParametersInfo(a, 0, out v, 0) ? v : -1; }
  public static Dictionary<IntPtr, string> Windows() {
    var all = new Dictionary<IntPtr, string>();
    EnumWindows(delegate(IntPtr w, IntPtr p) {
      if (!IsWindowVisible(w)) return true;
      int cloaked; DwmGetWindowAttribute(w, 14, out cloaked, 4);
      Rect r; GetWindowRect(w, out r);
      var c = new StringBuilder(200); GetClassName(w, c, 200);
      var t = new StringBuilder(300); GetWindowText(w, t, 300);
      all[w] = c + " '" + t + "' cloaked " + cloaked + " at " + r.L + "," + r.T + " " + (r.R - r.L) + "x" + (r.B - r.T);
      return true;
    }, IntPtr.Zero);
    return all;
  }
  public static void Glide(int x, int y) {
    var from = System.Windows.Forms.Cursor.Position;
    for (var i = 1; i <= 25; i++) {
      var w = System.Windows.Forms.Screen.PrimaryScreen.Bounds;
      var px = from.X + (x - from.X) * i / 25; var py = from.Y + (y - from.Y) * i / 25;
      mouse_event(0x8001, (px * 65535 + w.Width / 2) / (w.Width - 1), (py * 65535 + w.Height / 2) / (w.Height - 1), 0, UIntPtr.Zero);
      Thread.Sleep(15);
    }
  }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] public struct Data {
    public int cbSize; public IntPtr hWnd; public uint uID; public uint uFlags; public uint uCallbackMessage; public IntPtr hIcon;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string szTip;
    public uint dwState; public uint dwStateMask;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string szInfo;
    public uint uVersion;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)] public string szInfoTitle;
    public uint dwInfoFlags; public Guid guidItem; public IntPtr hBalloonIcon;
  }
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr LoadImage(IntPtr m, string f, uint t, int w, int h, uint l);
  public static void Sheet(string folder, string file) {
    using (var sheet = new System.Drawing.Bitmap(800, 700)) using (var g = System.Drawing.Graphics.FromImage(sheet)) {
      g.Clear(System.Drawing.Color.FromArgb(238, 238, 238));
      g.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.NearestNeighbor;
      g.PixelOffsetMode = System.Drawing.Drawing2D.PixelOffsetMode.Half;
      var y = 5;
      foreach (var name in new[] { "working", "wrong", "silent" }) {
        var x = 5;
        foreach (var size in new[] { 16, 20, 24, 32 }) {
          var handle = LoadImage(IntPtr.Zero, folder + "/" + name + ".ico", 1, size, size, 0x10);
          using (var icon = System.Drawing.Icon.FromHandle(handle)) using (var b = icon.ToBitmap()) g.DrawImage(b, x, y, b.Width * 6, b.Height * 6);
          x += size * 6 + 10;
        }
        y += 220;
      }
      sheet.Save(file);
    }
  }
  [DllImport("shell32.dll", CharSet = CharSet.Unicode)] static extern bool Shell_NotifyIcon(uint m, ref Data d);
  public static bool Icon(uint message, IntPtr window, uint flags, string tip, IntPtr icon) {
    var d = new Data(); d.cbSize = Marshal.SizeOf(typeof(Data)); d.hWnd = window; d.uID = 7; d.uFlags = flags;
    d.uCallbackMessage = 0x8001; d.szTip = tip; d.hIcon = icon; d.szInfo = ""; d.szInfoTitle = "";
    return Shell_NotifyIcon(message, ref d);
  }
}
'@
function Pump($ms) { $end = [DateTime]::Now.AddMilliseconds($ms); while ([DateTime]::Now -lt $end) { [System.Windows.Forms.Application]::DoEvents(); Start-Sleep -Milliseconds 20 } }
$Root = [System.Windows.Automation.AutomationElement]::RootElement
$All = [System.Windows.Automation.Condition]::TrueCondition
function Parts {
  $c = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ClassNameProperty, 'Shell_TrayWnd')
  $Root.FindFirst('Children', $c).FindAll('Descendants', $All)
}
function Find($like) { Parts | Where-Object { $_.Current.Name -like $like } | Select-Object -First 1 }
function Say($what) { Write-Output ("{0:HH:mm:ss.fff} {1}" -f [DateTime]::Now, $what) }
function Named($like) {
  $e = Find $like
  if ($e) { $n = $e.Current; "name '$($n.Name -replace '\s+',' ')' help '$($n.HelpText)' id '$($n.AutomationId)' class '$($n.ClassName)' at $($n.BoundingRectangle)" } else { 'no such part' }
}
function Shot($name) {
  $s = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds.Size
  $b = New-Object System.Drawing.Bitmap $s.Width, $s.Height
  [System.Drawing.Graphics]::FromImage($b).CopyFromScreen(0, 0, 0, 0, $s)
  $b.Save((Join-Path $env:PROBE_PICTURES "probe-$name.png"), [System.Drawing.Imaging.ImageFormat]::Png)
}
function Watch($name, $ms) {
  $start = [DateTime]::Now; $seen = @{}; $shot = $false
  while (([DateTime]::Now - $start).TotalMilliseconds -lt $ms) {
    [System.Windows.Forms.Application]::DoEvents()
    $now = [P]::Windows()
    foreach ($w in $now.Keys) {
      $text = $now[$w]
      if ($script:Before[$w] -ne $text -and $seen[$w] -ne $text) {
        $seen[$w] = $text
        $inside = ''
        try { $inside = (([System.Windows.Automation.AutomationElement]::FromHandle($w).FindAll('Subtree', $All) | ForEach-Object { $_.Current.Name -replace '\s+',' ' } | Where-Object { $_ }) -join ' / ') } catch { $inside = "$_" }
        if ($inside.Length -gt 300) { $inside = $inside.Substring(0, 300) }
        Say "  $name new window after $([int]([DateTime]::Now - $start).TotalMilliseconds) ms: $text says '$inside'"
      }
    }
    if (-not $shot -and ([DateTime]::Now - $start).TotalMilliseconds -gt 1300) { Shot $name; $shot = $true }
    Start-Sleep -Milliseconds 60
  }
  if ($seen.Count -eq 0) { Say "  $name opened no window" }
}
function Hover($like, $name, $glide = $true) {
  [P]::Glide(300, 400); Pump 1200
  $e = Find $like
  if (-not $e) { Say "  $name is not there"; return }
  $r = $e.Current.BoundingRectangle
  $x = [int]($r.X + $r.Width / 2); $y = [int]($r.Y + $r.Height / 2)
  $script:Before = [P]::Windows()
  if ($glide) { [P]::Glide($x, $y) } else { $null = [P]::SetCursorPos($x, $y); [P]::mouse_event(1, 1, 0, 0, [UIntPtr]::Zero) }
  Watch $name 3500
  Say "  $name while hovered: $(Named $like)"
  [P]::Glide(300, 400); Pump 500
}
`;

let count = 0;
const run = (script: string) => {
  count += 1;
  const file = NodePath.join(folder, `${count}.ps1`);
  NodeFS.writeFileSync(file, `${LIBRARY}\n${script}`);
  const args = ["-NoProfile", "-Sta", "-ExecutionPolicy", "Bypass", "-File", file];
  const { stdout, stderr } = NodeChildProcess.spawnSync("powershell.exe", args, {
    env: { ...env, PROBE_PICTURES: pictures, PROBE_ICONS: icons },
    encoding: "utf8",
    timeout: 100_000,
  });
  console.log(stdout + stderr);
};

try {
  run(String.raw`
[P]::Sheet($env:PROBE_ICONS, (Join-Path $env:PROBE_PICTURES 'probe-icons.png'))
Say "hover time $([P]::Setting(0x66)) ui effects $([P]::Setting(0x103E)) tooltip animation $([P]::Setting(0x1016)) message duration $([P]::Setting(0x2016)) client animation $([P]::Setting(0x1042))"
Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced' | Out-String | Write-Output
Parts | ForEach-Object { Write-Output "part '$($_.Current.Name -replace '\s+',' ')' $($_.Current.ClassName) $($_.Current.AutomationId)" }
Hover 'Start' 'start'
Hover 'File Explorer*' 'explorer'
Hover 'Clock*' 'clock'
Hover 'Volume*' 'volume'
`);
  run(String.raw`
$form = New-Object System.Windows.Forms.Form
$window = $form.Handle
$a = [System.Drawing.SystemIcons]::Information.Handle; $b = [System.Drawing.SystemIcons]::Error.Handle
Say "add: $([P]::Icon(0, $window, 7, 'Probe zero', $a))"
Pump 2500
Get-ChildItem 'HKCU:\Control Panel\NotifyIconSettings' | Where-Object { $_.GetValue('ExecutablePath') -like '*powershell.exe' } | ForEach-Object { Set-ItemProperty -Path $_.PSPath -Name IsPromoted -Type DWord -Value 1 }
Pump 3000
Say "after add: $(Named 'Probe*')"
Say "tip only: $([P]::Icon(1, $window, 4, 'Probe one', [IntPtr]::Zero))"; Pump 2000; Say (Named 'Probe*')
Hover 'Probe*' 'raw-one'
Say "after the hover: $(Named 'Probe*')"
Say "tip only again: $([P]::Icon(1, $window, 4, 'Probe two', [IntPtr]::Zero))"; Pump 2000; Say (Named 'Probe*')
Say "icon only: $([P]::Icon(1, $window, 2, '', $b))"; Pump 2000; Say (Named 'Probe*')
Say "tip and icon: $([P]::Icon(1, $window, 6, 'Probe three', $a))"; Pump 2000; Say (Named 'Probe*')
Say "tip and show: $([P]::Icon(1, $window, 0x84, 'Probe four', [IntPtr]::Zero))"; Pump 2000; Say (Named 'Probe*')
Say "message, icon, and tip: $([P]::Icon(1, $window, 7, 'Probe five', $b))"; Pump 2000; Say (Named 'Probe*')
Hover 'Probe*' 'raw-five'
Say "delete: $([P]::Icon(2, $window, 0, '', [IntPtr]::Zero)) add: $([P]::Icon(0, $window, 7, 'Probe six', $a))"; Pump 2000; Say (Named 'Probe*')
$null = [P]::Icon(2, $window, 0, '', [IntPtr]::Zero)
`);

  const app = await startApp([]);
  await visiblePage(app);
  await NodeTimersPromises.setTimeout(3000);
  showTrayIcon();
  await NodeTimersPromises.setTimeout(2000);
  const volume = async (percent: number, tooltip: string) => {
    await commandFromPage(app, { _tag: "SetVolume", volume: Volume.make(percent) });
    await waitFor(tooltip, async () => ((await app.tray()).tooltip === tooltip ? true : undefined));
    console.log(`Genta says ${JSON.stringify(tooltip)}`);
  };
  run(`Say (Named 'Genta*'); Hover 'Genta*' 'genta-working'; Hover 'Genta*' 'genta-jump' $false`);
  await volume(0, "Genta\nVolume 0, bel senyap");
  run(`Say (Named 'Genta*'); Hover 'Genta*' 'genta-silent'; Say (Named 'Genta*')`);
  await volume(100, "Genta");
  run(`Say (Named 'Genta*'); Hover 'Genta*' 'genta-again'; Say (Named 'Genta*')
# The keyboard, as a person without a mouse uses it.
$script:Before = [P]::Windows()
[P]::keybd_event(0x5B, 0, 0, [UIntPtr]::Zero); [P]::keybd_event(0x42, 0, 0, [UIntPtr]::Zero); [P]::keybd_event(0x42, 0, 2, [UIntPtr]::Zero); [P]::keybd_event(0x5B, 0, 2, [UIntPtr]::Zero)
Pump 800
for ($i = 0; $i -lt 4; $i++) {
  $f = [System.Windows.Automation.AutomationElement]::FocusedElement
  Say "focus is on '$($f.Current.Name -replace '\\s+',' ')'"
  Watch "keyboard-$i" 2000
  [P]::keybd_event(0x27, 0, 1, [UIntPtr]::Zero); [P]::keybd_event(0x27, 0, 3, [UIntPtr]::Zero)
  Pump 300
}
[P]::keybd_event(0x1B, 0, 0, [UIntPtr]::Zero); [P]::keybd_event(0x1B, 0, 2, [UIntPtr]::Zero)`);
} finally {
  await endEverything();
}
