# Start and tray

Genta starts with Windows, stays in the tray, and says so when it cannot ring bells.

## Sub-features

- `window`: a normal start opens the window. Closing it leaves Genta in the tray.
- `second`: a second start brings the window back and exits.
- `login`: the first run adds a login entry, and a start at login opens no window.
- `checkbox`: **Jalankan saat Windows dimulai** removes the entry and restores it, and the choice survives a restart.
- `task-manager`: an entry that Task Manager turned off stays off, and the checkbox shows it as off.
- `no-bells`: a database that cannot be opened gives a dialog and no window after about five seconds of new tries, and **Keluar** still works.

## How to get to it (user POV)

- Start Genta from its icon, or sign in to Windows.
- Right-click the tray icon for the menu.
- Open Task Manager, then **Startup apps**, to turn the entry off.

## Driving it with smoke.ts

Preconditions: the installed app on Windows. `smoke.ts` first removes an old login entry, so the run sees a first start.

- **First run.** The `Run` key of the current user holds `"<path>\Genta.exe" --start-in-tray`.
- **Checkbox.** `app.tray` reads the true value before anyone has opened the menu. `app.clickTray` clicks the real menu item, and `readLoginEntry` reads the registry after it.
- **Task Manager.** `disableLoginEntry` writes the bytes that Task Manager writes to `StartupApproved\Run`. `showTrayIcon` takes the icon out from behind the arrow of the taskbar. `rightClickTray` then moves the mouse to the icon and clicks its right button. The menu opens, and `app.tray` reads the checkbox. After a restart, the bytes are the same.
- **Start at login.** Start Genta with `--start-in-tray`. DevTools lists no page.
- **Damaged database.** Overwrite `genta.db` in the profile while Genta is off. UI Automation reads "Genta tidak dapat membunyikan bel." from the dialog, and the tray says it too.

## Gotchas

- The right click is real input, and it goes through Explorer. Do not send the message of Explorer to Genta instead. Electron ignores a message with a wrong icon number without a word, and that once looked like a menu that Windows refused.
- Electron opens the tray menu only when Windows lets Genta come to the front. Explorer passes that right on with a click.
- When no menu opens, the error says where the last click was and which window was there. The picture `tray-menu` shows the screen one second after it.
- `menu-will-show` fires each time the tray menu opens, although Electron's documentation names only `menu.popup()`. When Windows refuses, neither the menu nor the event comes.
- No check opens the menu from behind the arrow of the taskbar, where Windows puts the icon of a new program. No check moves the mouse to a menu item either. `app.clickTray` clicks the item inside Electron.
- Genta adds the entry only when none exists. A write to an entry that exists would undo Task Manager's switch.
- A checkout has no login entry and no checkbox, because the entry would start Electron without Genta.
- No check signs in to Windows. The runner cannot, so the harness starts Genta with the argument from the entry.
