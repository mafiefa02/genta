import { powershell } from "./smokeApp.ts";

/**
 * Sends Genta the message that Explorer sends for a right click on the tray icon. The names and
 * numbers come from Electron's `notify_icon_host.cc`. Electron opens the menu only when Windows lets
 * Genta come to the front. Explorer passes that right on, and Windows gives it to the program that
 * made the last input, so this script presses a key that no keyboard has.
 */
export const rightClickTray = (pid: number) =>
  powershell(`
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class Tray {
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string name, string title);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
  [DllImport("user32.dll")] static extern bool AllowSetForegroundWindow(uint pid);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr window, uint message, IntPtr icon, IntPtr happened);
  [DllImport("user32.dll")] static extern void keybd_event(byte key, byte scan, uint flags, UIntPtr extra);
  public static bool RightClick(uint pid) {
    var window = IntPtr.Zero;
    while ((window = FindWindowEx(IntPtr.Zero, window, "Electron_NotifyIconHostWindow", null)) != IntPtr.Zero) {
      uint owner;
      GetWindowThreadProcessId(window, out owner);
      if (owner != pid) continue;
      keybd_event(0x87, 0, 0, UIntPtr.Zero);
      keybd_event(0x87, 0, 2, UIntPtr.Zero);
      AllowSetForegroundWindow(pid);
      return PostMessage(window, 0x8001, (IntPtr)2, (IntPtr)0x0204);
    }
    return false;
  }
}
'@
if (-not [Tray]::RightClick(${pid})) { throw 'Genta has no tray icon.' }`);
