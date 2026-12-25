# Warnings

Genta says what is wrong while its window is closed. [docs/warnings.md](../../../../docs/warnings.md) has every case.

## Sub-features

- `ahead`: a notification says a minute ahead that a bell has no speaker.
- `lost`: a notification says once that a bell was missed, and why.
- `tray`: the tooltip and the first line of the menu say what is wrong.
- `icon`: the icon is blue while Genta works, gray when the user wants silence, and red when something is wrong.
- `silent`: the tooltip says that today is muted or that the volume is 0, until neither is true.
- `click`: a click on a notification opens the window.
- `calm`: the tray is normal again when the next bell rings, and a restart repeats no old warning.

## How to get to it (user POV)

Close the window and unplug the speaker before a bell. Hover over the tray icon, or right-click it.

## Driving it with smoke.ts

Preconditions: the installed app on Windows, in the tray without a window. `checkWarnings` and `checkCalmAgain` in `smokeWarnings.ts` do these steps:

- **Check the sender.** `Get-StartApps` gives the name Genta for the app id of the notifications.
- **Warn ahead.** The speaker is off, and a bell is one minute away. `app.notifications` has "Pengeras suara tidak ditemukan" with the time of the bell, and its outcome is `shown`. `notificationsInWindows` reads the same text from Windows' own list. The tooltip and the first line of the menu say it too. `expectOnHover` holds the mouse over the icon and reads the tooltip that opens.
- **Lose the bell.** After its minute, there is one "Bel ... terlewat." for each lost bell, and the warning ahead is gone, also from the list of Windows.
- **Click.** `app.clickNotification` opens the window.
- **Come back.** Turn the speaker on and close the window. When the next bell rings, the tooltip under the mouse is "Genta" and the menu starts with **Buka Genta**.
- **Silence.** `checkScreen` in `smokeScreen.ts` mutes the day and later sets the volume to 0, before the speaker is lost. After each, the tooltip says so in the words of the screen's headline.
- **Icon.** `checkTrayIcon` in `smokeTray.ts` takes the icon out from behind the arrow, moves the mouse away, and reads the pixels at the icon. The color of the tile must be the one of the state, on the light and the dark taskbar. It runs on a muted day, without a speaker, and after the last bell rang.
- **Restart.** The next start has no notification, and its tray is normal.

## Gotchas

- No check proves that a notification pops up. The computers of GitHub have **Do not disturb** on, so Windows puts it straight into its list. The pictures `notification-before` and `notification-after` show that list, opened with **Windows + N**.
- `app.clickNotification` sends the click inside Electron. No check clicks the notification on the desktop.
- Do not read the name of the icon from UI Automation in place of its tooltip. Explorer builds that name from the first tooltip and the present one, so it keeps the old text. A check that read it failed although the tooltip was right.
- The mouse has to move as a hand does, with `mouse_event`. When `SetCursorPos` places the pointer on the icon, the taskbar opens no tooltip.
- `app.tray` reads the menu that Genta gave to Windows. The picture `tray-menu-trouble` shows what Windows made of it.
- `checkTrayIcon` proves the color of the tile and not the drawing in it. Look at the pictures for that.
- The computers of GitHub show the taskbar at a scaling of 100 percent, so the pictures show only the drawings of 16 pixels.
- Genta shows no notification while its window has the focus, so close the window first.
- macOS refuses the notifications of an unsigned Electron, and their outcome is `failed` there.
- No check makes the installed app fail for half a minute. `watchTroubles.test.ts` covers it, with volume 0, a muted day, and a computer that was off.
