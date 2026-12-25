import * as Effect from "effect/Effect";
import * as Electron from "electron";

import { changeSettings } from "./settings.ts";
import { showProblem } from "./showProblem.ts";

/** Windows passes it at login, so Genta starts without a window. */
export const START_IN_TRAY = "--start-in-tray";

// The entry names the running program, and in a checkout that is Electron without Genta.
export const canStartAtLogin = process.platform === "win32" && Electron.app.isPackaged;

/** `false` also when the entry exists and Task Manager turned it off. */
export const startsAtLogin = () => Electron.app.getLoginItemSettings().executableWillLaunchAtLogin;

const setStartAtLogin = (openAtLogin: boolean) =>
  Electron.app.setLoginItemSettings({ openAtLogin, args: [START_IN_TRAY] });

/** Leaves an entry that exists alone, because writing it again would undo Task Manager's switch. */
export const registerAtLogin = Effect.sync(() => {
  if (Electron.app.getLoginItemSettings().launchItems.length === 0) setStartAtLogin(true);
});

/** Handles a click on the tray checkbox. */
export const toggleStartAtLogin = Effect.fn("toggleStartAtLogin")(function* (
  settingsFile: string,
  item: Electron.MenuItem,
) {
  // Electron flips the checkbox before it reports the click.
  const wanted = item.checked;
  const saved = yield* changeSettings(settingsFile, { startAtLogin: wanted }).pipe(
    Effect.tapError((error) => Effect.logError(error)),
    Effect.isSuccess,
  );
  if (saved) setStartAtLogin(wanted);
  item.checked = startsAtLogin();
  // Electron does not say when Windows refuses the change.
  if (item.checked !== wanted) {
    yield* showProblem({ message: "Pengaturan tidak dapat disimpan." });
  }
});
