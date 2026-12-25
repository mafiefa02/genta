# Warnings

Genta says what is wrong while its window is closed. [docs/warnings.md](../../../../docs/warnings.md) has every case.

## Sub-features

- `ahead`: a notification says a minute ahead that a bell has no speaker.
- `lost`: a notification says once that a bell was missed, and why.
- `tray`: the tooltip and the first line of the menu say what is wrong.
- `click`: a click on a notification opens the window.
- `calm`: the tray is normal again when the next bell rings, and a restart repeats no old warning.

## How to get to it (user POV)

Close the window and unplug the speaker before a bell. Hover over the tray icon, or right-click it.

## Driving it with smoke.ts

Preconditions: the installed app on Windows, in the tray without a window. `checkWarnings` and `checkCalmAgain` in `smokeWarnings.ts` do these steps:

- **Check the sender.** `Get-StartApps` gives the name Genta for the app id of the notifications.
- **Warn ahead.** The speaker is off, and a bell is one minute away. `app.notifications` has "Pengeras suara tidak ditemukan" with the time of the bell, and its outcome is `shown`. `notificationsInWindows` reads the same text from Windows' own list. The tooltip and the first line of the menu say it too, and `expectOnHover` reads the tooltip from Windows while the mouse is on the icon.
- **Lose the bell.** After its minute, there is one "Bel ... terlewat." for each lost bell, and the warning ahead is gone, also from the list of Windows.
- **Click.** `app.clickNotification` opens the window.
- **Come back.** Turn the speaker on and close the window. When the next bell rings, the tooltip is "Genta" and the menu starts with **Buka Genta**.
- **Restart.** The next start has no notification, and its tray is normal.

## Gotchas

- No check proves that a notification pops up. The computers of GitHub have **Do not disturb** on, so Windows puts it straight into its list. The pictures `notification-before` and `notification-after` show that list, opened with **Windows + N**.
- `app.clickNotification` sends the click inside Electron. No check clicks the notification on the desktop.
- The taskbar can keep the old text of an icon for a script until the mouse comes to it. So read the tooltip on hover, and look at `tray-tooltip-trouble` and `tray-tooltip`.
- `app.tray` reads the menu that Genta gave to Windows. The picture `tray-menu-trouble` shows what Windows made of it.
- Genta shows no notification while its window has the focus, so close the window first.
- macOS refuses the notifications of an unsigned Electron, and their outcome is `failed` there.
- No check makes the installed app fail for half a minute. `watchTroubles.test.ts` covers it, with volume 0, a muted day, and a computer that was off.
