import { powershell } from "./smokeApp.ts";
import { saveScreenPicture } from "./windowsLook.ts";

const WINDOWS_KEY = 0x5b;
const N_KEY = 0x4e;
const ESCAPE_KEY = 0x1b;

const APP_ID = "com.mafiefa.genta";

/** The name that Windows writes above a notification of Genta. It comes from the Start menu. */
export const senderOfNotifications = () =>
  powershell(`(Get-StartApps | Where-Object AppID -eq '${APP_ID}').Name`).trim();

const linesOf = (output: string) => output.split(/\r?\n/).filter((line) => line !== "");

/** The notifications of Genta that Windows has in its list. */
export const notificationsInWindows = () =>
  linesOf(
    powershell(`
$ErrorActionPreference = 'Stop'
$null = [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
[Windows.UI.Notifications.ToastNotificationManager]::History.GetHistory('${APP_ID}') | ForEach-Object {
  ($_.Content.GetElementsByTagName('text') | ForEach-Object { $_.InnerText }) -join ' '
}`),
  );

/** What a screen reader hears at each part of the taskbar. For a tray icon, it is the tooltip. */
export const namesInTaskbar = () =>
  linesOf(
    powershell(`
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$bar = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ClassNameProperty, 'Shell_TrayWnd')
[System.Windows.Automation.AutomationElement]::RootElement.FindFirst('Children', $bar).FindAll('Descendants', [System.Windows.Automation.Condition]::TrueCondition) |
  ForEach-Object { $_.Current.Name -replace '\\s+', ' ' } | Where-Object { $_ }`),
  );

/** The texts of the tooltips that are open now. */
export const openTooltips = () =>
  linesOf(
    powershell(`
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
[System.Windows.Automation.AutomationElement]::RootElement.FindAll('Children', [System.Windows.Automation.Condition]::TrueCondition) |
  Where-Object { $_.Current.ClassName -match 'Popup|tooltip' } |
  ForEach-Object { $_; $_.FindAll('Descendants', [System.Windows.Automation.Condition]::TrueCondition) } |
  ForEach-Object { $_.Current.Name -replace '\\s+', ' ' } | Where-Object { $_ }`),
  );

const press = (keys: ReadonlyArray<number>) =>
  powershell(`
Add-Type -Name Keys -Namespace Genta -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte key, byte scan, uint flags, UIntPtr extra);'
${keys.map((key) => `[Genta.Keys]::keybd_event(${key}, 0, 0, [UIntPtr]::Zero)`).join("\n")}
${keys.map((key) => `[Genta.Keys]::keybd_event(${key}, 0, 2, [UIntPtr]::Zero)`).join("\n")}
Start-Sleep -Milliseconds 1500`);

/**
 * Takes a picture of the list of notifications, which **Windows + N** opens. A new notification may
 * not pop up at all, because the computers of GitHub do not want to be disturbed.
 */
export const saveNotificationsPicture = (file: string) => {
  press([WINDOWS_KEY, N_KEY]);
  try {
    saveScreenPicture(file);
  } finally {
    press([ESCAPE_KEY]);
  }
};
