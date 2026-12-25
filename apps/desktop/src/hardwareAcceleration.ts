import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Electron from "electron";

import { showProblem } from "./showProblem.ts";
import { changeSettings } from "./settings.ts";
import { START_IN_TRAY } from "./startAtLogin.ts";

/** Handles a click on the tray checkbox. Electron reads the switch only at startup, so a change restarts Genta. */
export const toggleHardwareAcceleration = Effect.fn("toggleHardwareAcceleration")(function* (
  settingsFile: string,
  item: Electron.MenuItem,
) {
  // Electron flips the checkbox before it reports the click.
  const wanted = item.checked;
  const undo = () => {
    item.checked = !wanted;
    item.enabled = true;
  };
  // One question at a time.
  item.enabled = false;

  const { response } = yield* Effect.promise(() =>
    Electron.dialog.showMessageBox({
      type: "question",
      title: "Genta",
      message: wanted ? "Aktifkan akselerasi grafis?" : "Nonaktifkan akselerasi grafis?",
      detail: "Genta akan dimulai ulang untuk menerapkan perubahan ini.",
      buttons: ["Mulai ulang", "Batal"],
      defaultId: 0,
      cancelId: 1,
    }),
  );
  if (response !== 0) {
    undo();
    return;
  }

  const saved = yield* changeSettings(settingsFile, { hardwareAcceleration: wanted }).pipe(
    Effect.tapError((error) => Effect.logError(error)),
    Effect.isSuccess,
  );
  if (!saved) {
    undo();
    yield* showProblem({ message: "Pengaturan tidak dapat disimpan." });
    return;
  }

  // `pnpm dev` stops its UI server together with the app, so a restarted app would have no page.
  const devUrl = yield* Config.option(Config.String("GENTA_UI_DEV_URL"));
  if (Option.isNone(devUrl)) {
    // Someone is at the computer, so Genta comes back with its window, even when it started at login.
    Electron.app.relaunch({ args: process.argv.slice(1).filter((arg) => arg !== START_IN_TRAY) });
  }
  Electron.app.quit();
});
