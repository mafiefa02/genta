---
name: verify-genta
description: Drive the real Genta app (Electron, tray, hidden sound window, SQLite record) and prove that bells ring once, that silence is recorded, that a person can run Genta from its screen, and that Genta starts with Windows. Use after any change to apps/desktop/src (the bell engine, the sound player, the window bridge, the tray, the login entry, or main.ts), to apps/ui, to the smoke scripts, or to the installer, and before you call such a change done.
---

# Verify Genta

Genta is one Electron app that lives in the tray. The harness reaches it in three ways:

- **As a person.** `openScreen` in `screenPage.ts` finds a control by its role and visible name, then sends real mouse and key events through DevTools.
- **Through the bridge.** `askPage` in `smokeApp.ts` runs a script in the open window. The script uses `window.genta`, as the screen does.
- **Through a test hook**, `apps/desktop/src/smokeHook.ts`. It plays sounds, brings in a sound file, reads the record, the tray, and the notifications, and counts the snapshots that Genta took. The hook listens only when the program that started Genta opened a Node message channel. Windows never does that.

`apps/desktop/scripts/smoke.ts` is the harness. It starts the app, drives it, reads the record from the running engine, and exits with an error at the first check that fails.

A check on Windows is the proof, because Genta ships only there. A run on macOS is a quick look at the engine and the wiring.

## Launch

On macOS, build first. The harness runs `dist-electron`, never the sources.

```sh
pnpm build
cd apps/desktop
node scripts/smoke.ts
```

The run takes about fourteen minutes, because it waits for real bells in real minutes. Start it in the background. Run one instance at a time: a Mac with 8 GB of memory has no room for two. Leave its window alone during the run, because a real click can stop a bell or mute the day.

The harness makes a new profile in the temporary folder through `GENTA_USER_DATA_DIR`, so it never opens the user's own Genta data. On macOS it always passes `--mute-audio`. **Never start Genta with bells in another way on a Mac, because the user can hear it.**

On Windows, the `Windows` job in `.github/workflows/ci.yml` builds the installer, installs it, adds a virtual speaker, and runs:

```sh
node apps/desktop/scripts/smoke.ts --executable "$env:LOCALAPPDATA\Programs\genta\Genta.exe" --pictures "$env:RUNNER_TEMP\pictures"
```

Do not run this command on a computer that someone uses. It turns the speakers off and on, moves the mouse, changes the time zone and the light or dark mode of apps and of the taskbar, puts Genta's icon on the taskbar, and removes and rewrites Genta's login entry. It restores the speakers, the time zone, and the mode, also after a failed check.

## Doctor

Before you blame the app, check these:

- `ls -l apps/desktop/dist-electron/main.cjs` is newer than your last edit.
- `ls apps/ui/dist/index.html` exists. Without it the window stays blank.
- `ps -axo pid,args | grep genta-smoke` shows no Genta from an earlier run. Each harness process carries its profile folder, `genta-smoke-`, in its arguments.

## Drive

| Lines that start with `ok:`                                   | Where          | Feature file                                 |
| ------------------------------------------------------------- | -------------- | -------------------------------------------- |
| The window, the tray, and a second launch                     | macOS, Windows | [start-and-tray](features/start-and-tray.md) |
| The sound player                                              | macOS, Windows | [ring-bells](features/ring-bells.md)         |
| `window.genta`, its updates, and the stop after a close       | macOS, Windows | [window-bridge](features/window-bridge.md)   |
| The screen: first day, edit, ring by hand, mute, and volume 0 | macOS, Windows | [use-the-screen](features/use-the-screen.md) |
| Sounds that a person brings in, and the usual sound           | macOS, Windows | [own-sounds](features/own-sounds.md)         |
| The screen: sounds of the bells, and bells without a weekday  | macOS, Windows | [own-sounds](features/own-sounds.md)         |
| The screen: a day off, its early end, and bells for one date  | macOS, Windows | [calendar](features/calendar.md)             |
| The screen without a speaker                                  | Windows        | [use-the-screen](features/use-the-screen.md) |
| A bell rings, a restart repeats nothing, a quit cuts a bell   | macOS, Windows | [ring-bells](features/ring-bells.md)         |
| A bell without a speaker, and a change of the time zone       | Windows        | [ring-bells](features/ring-bells.md)         |
| A lost speaker with the window closed: notifications and tray | Windows        | [warnings](features/warnings.md)             |
| The tray icon when Genta works, is silent, or has a problem   | Windows        | [warnings](features/warnings.md)             |
| The login entry, the tray checkbox, and Task Manager's switch | Windows        | [start-and-tray](features/start-and-tray.md) |
| A damaged database                                            | Windows        | [start-and-tray](features/start-and-tray.md) |

What to run after a change:

- **The engine, the database, or the clock** (`src/bells`): run the tests in `src/bells`, then the harness on both systems. When the rules change, also read the `verify-bell-engine` skill if the repo has it. It checks the design, and this skill checks the app.
- **The sound player** (`src/sound`): the harness on Windows. Only that run measures sound at the speaker.
- **The sounds that a person brings in** (`soundFolder.ts`, `connectWindow.ts`): run `sounds.test.ts` in `src/screen`, then the harness on Windows. Click through the file window by hand on Windows, because no script can.
- **The calendar** (`calendar.ts`, `ringRecord.ts`, and `Calendar.ts` in `apps/ui`): run both files `calendar.test.ts` and `Calendar.play.test.ts`, then the harness on both systems. Only the tests change the date.
- **The window bridge** (`src/screen`, `mainWindow.ts`): run the tests in `src/screen`, then the harness on both systems. The tests cover what is sent and when. Only the harness covers the preload, the sender check, and the close of a real window.
- **The screen** (`apps/ui`): run the tests in `apps/ui`, then the harness on both systems. The tests use a fake Genta. Only the harness joins the real screen to the real main process.
- **The warnings** (`watchTroubles.ts`, `notifications.ts`, `problems.ts`): run `watchTroubles.test.ts` and `problems.test.ts`, then the harness on Windows. A run on macOS raises no warning.
- **`main.ts`, the tray, the login entry, or the installer**: the harness on Windows.

To look at one state yourself, write a script in the scratch folder and import the same harness:

```ts
import { endEverything, startApp } from "<repo>/apps/desktop/scripts/smokeApp.ts";

try {
  const app = await startApp(["--start-in-tray"]);
  const minute = await app.clock();
  console.log(minute, await app.report(minute.slice(0, 10)));
} finally {
  await endEverything();
}
```

Run it with `node <script>` from `apps/desktop`. `app.send` takes every command in `smokeHook.ts`, and `app.clickTray` clicks a tray item by its label. With an open window, `const screen = await openScreen(app)` gives `screen.click("button", "Ubah")`, `screen.drag(/^Volume/, "lowest")`, `screen.type`, and `screen.picture`.

## Evidence

- Keep the whole output. Each `ok:` line names one proven behavior, and the table at the end has the memory of each state. In CI the table is also in the job summary.
- A bell needs two proofs: the speaker meter heard it in its minute, and the record says `rang`. Silence also needs two: the meter heard nothing, and the record says why.
- `--pictures <folder>` saves the screen in each state, in light and dark. On Windows, a file that ends in `-window` shows the whole window with its title bar, `tray-menu` shows the open menu of the tray icon, `tray-menu-trouble` shows it without a speaker, the names that start with `tray-tooltip` show the tooltip under the mouse, `tray-working`, `tray-silent`, and `tray-wrong` show the icon on the light and the dark taskbar, and `notification-before` and `notification-after` show the notification list of Windows around a lost bell. CI uploads them as `genta-screen-pictures`. Look at them, because no check judges how the screen looks.
- The meter exists only on Windows. On macOS, report the record alone, and say that no sound was measured.
- When you add a behavior, add its check to the harness, and make it fail once by breaking the code. A script of your own that imports one check, such as `checkSoundScreen`, shows that in a few minutes.

## Cleanup

The harness ends every process that it started and deletes its profile, also when a check fails. It ends only processes that it saw in its own process tree. After an aborted run, find leftovers with the `ps` command from **Doctor**, and end them by PID. Save the output outside the profile folder, because the profile is deleted.
