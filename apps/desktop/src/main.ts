import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FiberSet from "effect/FiberSet";
import * as Option from "effect/Option";
import * as Electron from "electron";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Electron takes plain Node paths.
import * as NodePath from "node:path";

import { toggleHardwareAcceleration } from "./hardwareAcceleration.ts";
import { makeMainWindow } from "./mainWindow.ts";
import { readSettings } from "./settings.ts";
import { answerSoundChecks } from "./sound/soundCheck.ts";
import { soundPlayerLive } from "./sound/soundPlayerLive.ts";

// Windows ties the taskbar and notifications to the installed app by this id, so it equals
// `appId` in electron-builder.ts.
const APP_ID = "com.mafiefa.genta";

const trayIcon = () =>
  process.platform === "win32"
    ? NodePath.join(__dirname, "../build/icon.ico")
    : Electron.nativeImage
        .createFromPath(NodePath.join(__dirname, "../build/icon.png"))
        .resize({ width: 18, height: 18 });

type TrayOptions = {
  readonly hardwareAcceleration: boolean;
  readonly open: () => void;
  readonly onToggleAcceleration: (item: Electron.MenuItem) => void;
};

const makeTray = ({ hardwareAcceleration, open, onToggleAcceleration }: TrayOptions) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const tray = new Electron.Tray(trayIcon());
      tray.setToolTip("Genta");
      tray.setContextMenu(
        Electron.Menu.buildFromTemplate([
          { label: "Buka Genta", click: open },
          // In the tray, because a broken graphics driver can leave the window blank.
          {
            label: "Akselerasi grafis",
            type: "checkbox",
            checked: hardwareAcceleration,
            click: onToggleAcceleration,
          },
          { type: "separator" },
          { label: "Keluar", click: () => Electron.app.quit() },
        ]),
      );
      tray.on("click", open);
      return tray;
    }),
    (tray) => Effect.sync(() => tray.destroy()),
  );

const holdUntilQuit = Effect.callback<void>((resume) => {
  Electron.app.on("before-quit", (event) => {
    event.preventDefault();
    resume(Effect.void);
  });
});

const main = Effect.gen(function* () {
  const userDataDir = yield* Config.option(Config.String("GENTA_USER_DATA_DIR"));
  if (Option.isSome(userDataDir)) Electron.app.setPath("userData", userDataDir.value);
  // The lock belongs to the profile, so it comes after the path.
  if (!Electron.app.requestSingleInstanceLock()) return;

  Electron.app.setAppUserModelId(APP_ID);
  Electron.Menu.setApplicationMenu(null);
  const settingsFile = NodePath.join(Electron.app.getPath("userData"), "settings.json");
  const { hardwareAcceleration } = yield* readSettings(settingsFile);
  if (!hardwareAcceleration) Electron.app.disableHardwareAcceleration();
  // Without a listener, Electron quits when the last window closes.
  Electron.app.on("window-all-closed", () => {});
  yield* Effect.promise(() => Electron.app.whenReady());

  const mainWindow = yield* makeMainWindow;
  const run = yield* FiberSet.makeRuntime();
  const open = () => void run(mainWindow.open);
  Electron.app.on("second-instance", open);
  yield* makeTray({
    hardwareAcceleration,
    open,
    onToggleAcceleration: (item) => void run(toggleHardwareAcceleration(settingsFile, item)),
  });
  open();
  yield* answerSoundChecks;
  yield* holdUntilQuit;
}).pipe(
  // oxlint-disable-next-line effecttsgo/strict-effect-provide -- this is the entry point
  Effect.provide(soundPlayerLive),
  Effect.scoped,
  Effect.tapCause((cause) => Effect.logError(cause)),
  Effect.onExit((exit) => Effect.sync(() => Electron.app.exit(Exit.isSuccess(exit) ? 0 : 1))),
);

Effect.runFork(main);
