import { powershell } from "./smokeApp.ts";

const APP_ID = "com.mafiefa.genta";

/** The name that Windows writes above a notification of Genta. It comes from the Start menu. */
export const senderOfNotifications = () =>
  powershell(`(Get-StartApps | Where-Object AppID -eq '${APP_ID}').Name`).trim();

/** The notifications of Genta that Windows still has in its list, one per line. */
export const notificationsInWindows = () =>
  powershell(`
$ErrorActionPreference = 'Stop'
$null = [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
[Windows.UI.Notifications.ToastNotificationManager]::History.GetHistory('${APP_ID}') | ForEach-Object {
  ($_.Content.GetElementsByTagName('text') | ForEach-Object { $_.InnerText }) -join ' '
}`).trim();

/** What a screen reader hears at the icons of the taskbar, which is the tooltip of each. */
export const namesInTaskbar = () =>
  powershell(`
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$bar = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ClassNameProperty, 'Shell_TrayWnd')
[System.Windows.Automation.AutomationElement]::RootElement.FindFirst('Children', $bar).FindAll('Descendants', [System.Windows.Automation.Condition]::TrueCondition) |
  ForEach-Object { $_.Current.Name -replace '\\s+', ' ' } | Where-Object { $_ }`).trim();
