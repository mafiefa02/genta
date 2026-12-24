# Start and tray

Genta starts with Windows, stays in the tray, and says so when it cannot ring bells.

## Sub-features

- `window`: a normal start opens the window. Closing it leaves Genta in the tray.
- `second`: a second start brings the window back and exits.
- `login`: the first run adds a login entry, and a start at login opens no window.
- `checkbox`: **Jalankan saat Windows dimulai** removes the entry and restores it, and the choice survives a restart.
- `task-manager`: an entry that Task Manager turned off stays off, and the checkbox shows it as off.
- `no-bells`: a database that cannot be opened gives a dialog and no window, and **Keluar** still works.

## How to get to it (user POV)

- Start Genta from its icon, or sign in to Windows.
- Right-click the tray icon for the menu.
- Open Task Manager, then **Startup apps**, to turn the entry off.

## Driving it with smoke.ts

Preconditions: the installed app on Windows. `smoke.ts` first removes an old login entry, so the run sees a first start.

- **First run.** The `Run` key of the current user holds `"<path>\Genta.exe" --start-in-tray`.
- **Checkbox.** `app.clickTray` clicks the real menu item, and `readLoginEntry` reads the registry after it.
- **Task Manager.** `disableLoginEntry` writes the bytes that Task Manager writes to `StartupApproved\Run`. `app.trayCheckbox` refreshes the menu, as an opening does, and reads the checkbox. After a restart, the bytes are the same.
- **Start at login.** Start Genta with `--start-in-tray`. DevTools lists no page.
- **Damaged database.** Overwrite `genta.db` in the profile while Genta is off. UI Automation reads "Genta tidak dapat membunyikan bel." from the dialog.

## Gotchas

- No check opens the tray menu on the screen. The harness sends `menu-will-show`, the event that Electron sends when the menu opens.
- Genta adds the entry only when none exists. A write to an entry that exists would undo Task Manager's switch.
- A checkout has no login entry and no checkbox, because the entry would start Electron without Genta.
- No check signs in to Windows. The runner cannot, so the harness starts Genta with the argument from the entry.
