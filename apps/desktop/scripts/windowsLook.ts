import { powershell } from "./smokeApp.ts";

const PERSONALIZE = String.raw`HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize`;

export type Theme = "light" | "dark";

/** Does what **Choose your mode** in Windows' settings does. Gives the way back. */
export const switchTheme = (theme: Theme) => {
  const before = powershell(
    `(Get-ItemProperty -Path '${PERSONALIZE}' -ErrorAction SilentlyContinue).AppsUseLightTheme`,
  ).trim();
  const set = (value: string) =>
    powershell(`
$ErrorActionPreference = 'Stop'
if (-not (Test-Path '${PERSONALIZE}')) { New-Item -Path '${PERSONALIZE}' -Force | Out-Null }
Set-ItemProperty -Path '${PERSONALIZE}' -Name AppsUseLightTheme -Type DWord -Value ${value}`);
  set(theme === "light" ? "1" : "0");
  // Windows is light when the value is missing.
  return () => set(before === "" ? "1" : before);
};

/** Takes a picture of everything on the main screen, with its taskbar and open menus. */
export const saveScreenPicture = (file: string) =>
  powershell(`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing, System.Windows.Forms
$size = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds.Size
$picture = New-Object System.Drawing.Bitmap $size.Width, $size.Height
[System.Drawing.Graphics]::FromImage($picture).CopyFromScreen(0, 0, 0, 0, $size)
$picture.Save('${file}', [System.Drawing.Imaging.ImageFormat]::Png)`);

/** Takes a picture of the whole window, with its title bar, also when another window covers it. */
export const saveWindowPicture = (pid: number, file: string) =>
  powershell(`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class Window {
  public struct Rect { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr window, out Rect rect);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr window, IntPtr target, uint flags);
}
'@
$window = (Get-Process -Id ${pid}).MainWindowHandle
$rect = New-Object Window+Rect
if (-not [Window]::GetWindowRect($window, [ref]$rect)) { throw 'Genta has no window.' }
$picture = New-Object System.Drawing.Bitmap ($rect.Right - $rect.Left), ($rect.Bottom - $rect.Top)
$graphics = [System.Drawing.Graphics]::FromImage($picture)
$target = $graphics.GetHdc()
$printed = [Window]::PrintWindow($window, $target, 2)
$graphics.ReleaseHdc($target)
if (-not $printed) { throw 'Windows did not print the window.' }
$picture.Save('${file}', [System.Drawing.Imaging.ImageFormat]::Png)`);
