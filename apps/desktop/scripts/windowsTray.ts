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
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
public static class Tray {
  public struct Icon { public int Size; public IntPtr Window; public uint Id; public Guid Guid; }
  public struct Rect { public int Left, Top, Right, Bottom; }
  public struct Point { public int X, Y; }
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string name, string title);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
  [DllImport("shell32.dll")] static extern int Shell_NotifyIconGetRect(ref Icon icon, out Rect rect);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern void mouse_event(uint flags, int x, int y, uint data, UIntPtr extra);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point point);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder name, int size);
  static Point MoveTo(uint pid) {
    var window = IntPtr.Zero;
    uint owner = 0;
    while (owner != pid) {
      window = FindWindowEx(IntPtr.Zero, window, "Electron_NotifyIconHostWindow", null);
      if (window == IntPtr.Zero) throw new Exception("Genta has no window for its tray icon.");
      GetWindowThreadProcessId(window, out owner);
    }
    // Electron's notify_icon_host.cc gives 3 to the first icon. Windows refuses a wrong number.
    var icon = new Icon { Size = Marshal.SizeOf(typeof(Icon)), Window = window, Id = 3 };
    Rect rect;
    Marshal.ThrowExceptionForHR(Shell_NotifyIconGetRect(ref icon, out rect));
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
  public static void Leave() {
    if (!SetCursorPos(200, 200)) throw new Exception("Windows did not move the mouse.");
    Thread.Sleep(1000);
  }
  public static void Hover(uint pid) {
    MoveTo(pid);
    // A jump of the pointer is no movement to every program, and this is.
    mouse_event(0x0001, 1, 0, 0, UIntPtr.Zero);
    Thread.Sleep(1500);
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

export const leaveTray = () => powershell(`${TRAY}[Tray]::Leave()`);

/** Holds the mouse over the tray icon. No tooltip opened from it on the computers of GitHub. */
export const hoverTray = (pid: number) => powershell(`${TRAY}[Tray]::Hover(${pid})`);
