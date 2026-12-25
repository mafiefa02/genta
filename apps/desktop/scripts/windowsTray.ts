import { powershell } from "./smokeApp.ts";

const ICONS = String.raw`HKCU:\Control Panel\NotifyIconSettings`;

/**
 * Does what a drag of the icon out of the overflow, or **Other system tray icons** in Windows'
 * settings, does. Windows hides the icon of a new program behind the arrow of the taskbar.
 */
export const showTrayIcon = () =>
  powershell(`
$ErrorActionPreference = 'Stop'
$icons = Get-ChildItem '${ICONS}' | Where-Object { $_.GetValue('ExecutablePath') -like '*\\Genta.exe' }
if (-not $icons) { throw 'Windows does not know the tray icon of Genta.' }
$icons | ForEach-Object { Set-ItemProperty -Path $_.PSPath -Name IsPromoted -Type DWord -Value 1 }`);

const TRAY = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
public static class Tray {
  public struct IconId { public int Size; public IntPtr Window; public uint Id; public Guid Guid; }
  public struct Rect { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string name, string title);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
  [DllImport("shell32.dll")] static extern int Shell_NotifyIconGetRect(ref IconId icon, out Rect rect);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] static extern bool GetCursorPos(out Point point);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int index);
  [DllImport("user32.dll")] static extern void mouse_event(uint flags, int x, int y, uint data, UIntPtr extra);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point point);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder name, int size);
  static Rect Find(uint pid) {
    var window = IntPtr.Zero;
    uint owner = 0;
    while (owner != pid) {
      window = FindWindowEx(IntPtr.Zero, window, "Electron_NotifyIconHostWindow", null);
      if (window == IntPtr.Zero) throw new Exception("Genta has no window for its tray icon.");
      GetWindowThreadProcessId(window, out owner);
    }
    // Electron's notify_icon_host.cc gives 3 to the first icon. Windows refuses a wrong number.
    var icon = new IconId { Size = Marshal.SizeOf(typeof(IconId)), Window = window, Id = 3 };
    Rect rect;
    Marshal.ThrowExceptionForHR(Shell_NotifyIconGetRect(ref icon, out rect));
    return rect;
  }
  static Point MoveTo(uint pid) {
    var rect = Find(pid);
    var at = new Point { X = (rect.Left + rect.Right) / 2, Y = (rect.Top + rect.Bottom) / 2 };
    if (!SetCursorPos(at.X, at.Y)) throw new Exception("Windows did not move the mouse.");
    return at;
  }
  public static string RightClick(uint pid) {
    var at = MoveTo(pid);
    Thread.Sleep(300);
    var name = new StringBuilder(256);
    GetClassName(WindowFromPoint(at), name, name.Capacity);
    mouse_event(0x0008, 0, 0, 0, UIntPtr.Zero);
    mouse_event(0x0010, 0, 0, 0, UIntPtr.Zero);
    return at.X + ", " + at.Y + " on " + name;
  }
  public static string Colors(uint pid) {
    var rect = Find(pid);
    using (var picture = new Bitmap(rect.Right - rect.Left, rect.Bottom - rect.Top)) {
      using (var graphics = Graphics.FromImage(picture)) graphics.CopyFromScreen(rect.Left, rect.Top, 0, 0, picture.Size);
      var counts = new Dictionary<string, int>();
      for (var x = 0; x < picture.Width; x++) for (var y = 0; y < picture.Height; y++) {
        var color = picture.GetPixel(x, y).Name.Substring(2);
        counts[color] = counts.ContainsKey(color) ? counts[color] + 1 : 1;
      }
      var lines = new List<string>();
      foreach (var each in counts) lines.Add(each.Key + " " + each.Value);
      return string.Join(",", lines);
    }
  }
  // Moves as a hand does. The taskbar opens no tooltip for a pointer that SetCursorPos has placed.
  static void Glide(int x, int y) {
    Point from;
    GetCursorPos(out from);
    int right = GetSystemMetrics(0) - 1, bottom = GetSystemMetrics(1) - 1;
    for (var step = 1; step <= 25; step++) {
      int atX = from.X + (x - from.X) * step / 25, atY = from.Y + (y - from.Y) * step / 25;
      mouse_event(0x8001, (atX * 65535 + right / 2) / right, (atY * 65535 + bottom / 2) / bottom, 0, UIntPtr.Zero);
      Thread.Sleep(15);
    }
  }
  public static List<IntPtr> Popups() {
    var open = new List<IntPtr>();
    var window = IntPtr.Zero;
    while ((window = FindWindowEx(IntPtr.Zero, window, "Xaml_WindowedPopupClass", null)) != IntPtr.Zero)
      if (IsWindowVisible(window)) open.Add(window);
    return open;
  }
  public static void Leave() {
    Glide(200, 200);
    Thread.Sleep(1000);
  }
  public static void Hover(uint pid) {
    var rect = Find(pid);
    Glide((rect.Left + rect.Right) / 2, (rect.Top + rect.Bottom) / 2);
  }
}
'@
`;

/**
 * Moves the mouse to the tray icon and clicks its right button. The click goes through Explorer, as
 * a person's does. Gives the place of the click, for when no menu opens.
 */
export const rightClickTray = (pid: number) =>
  powershell(`${TRAY}[Tray]::RightClick(${pid})`).trim();

/** The colors at the tray icon on the taskbar, each with its number of pixels. */
export const colorsOfTray = (pid: number) =>
  new Map(
    powershell(`${TRAY}[Tray]::Colors(${pid})`)
      .trim()
      .split(",")
      .map((each) => {
        const [color = "", count] = each.split(" ");
        return [color, Number(count)];
      }),
  );

export const leaveTray = () => powershell(`${TRAY}[Tray]::Leave()`);

/**
 * Holds the mouse over the tray icon and reads the tooltip that opens, which is what a person sees.
 * The name of the icon in UI Automation is no substitute. Explorer builds it from the first tooltip
 * and the present one, so it still has the old text after every change.
 */
export const tooltipOnHover = (pid: number) =>
  powershell(`${TRAY}
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$everything = [System.Windows.Automation.Condition]::TrueCondition
[Tray]::Hover(${pid})
$deadline = (Get-Date).AddSeconds(4)
do {
  Start-Sleep -Milliseconds 200
  # The desktop does not list this popup among its children, so its window leads to it.
  $parts = @([Tray]::Popups() | ForEach-Object { [System.Windows.Automation.AutomationElement]::FromHandle($_).FindAll('Subtree', $everything) } | ForEach-Object { $_.Current })
  $open = @($parts | Where-Object ClassName -eq 'ToolTip')
} until ($open.Count -gt 0 -or (Get-Date) -gt $deadline)
if ($open.Count -gt 0) { $open.Name -join ' / ' }
else { "none, only: $(($parts | ForEach-Object { $_.ClassName + ' ' + $_.Name }) -join ', ')" }`)
    .replaceAll(/\s+/g, " ")
    .trim();
