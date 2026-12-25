import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodePathService from "@effect/platform-node/NodePath";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FiberSet from "effect/FiberSet";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Electron from "electron";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Electron takes plain Node paths.
import * as NodePath from "node:path";

import { explainNoBells } from "./explainNoBells.ts";
import { followTimeZone } from "./followTimeZone.ts";
import { toggleHardwareAcceleration } from "./hardwareAcceleration.ts";
import { makeMainWindow } from "./mainWindow.ts";
import { makeNotifications } from "./notifications.ts";
import { NO_BELLS } from "./screen/problems.ts";
import { readSettings } from "./settings.ts";
import { answerSmokeChecks } from "./smokeHook.ts";
import { soundPlayerLive, soundsFolder } from "./sound/soundPlayerLive.ts";
import {
  canStartAtLogin,
  registerAtLogin,
  START_IN_TRAY,
  toggleStartAtLogin,
} from "./startAtLogin.ts";
import { startEngine } from "./startEngine.ts";
import { makeTray } from "./tray.ts";
import { watchTroubles } from "./watchTroubles.ts";

// Windows ties the taskbar and notifications to the installed app by this id, so it equals
// `appId` in electron-builder.ts.
const APP_ID = "com.mafiefa.genta";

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
  const { hardwareAcceleration, startAtLogin } = yield* readSettings(settingsFile);
  if (!hardwareAcceleration) Electron.app.disableHardwareAcceleration();
  // Without a listener, Electron quits when the last window closes.
  Electron.app.on("window-all-closed", () => {});
  yield* Effect.promise(() => Electron.app.whenReady());

  if (canStartAtLogin && startAtLogin) yield* registerAtLogin;

  // The bells do not wait for it.
  yield* Effect.forkScoped(followTimeZone);
  const engine = yield* Effect.exit(
    startEngine({
      databaseFile: NodePath.join(Electron.app.getPath("userData"), "genta.db"),
      soundsFolder: soundsFolder(),
    }),
  );
  if (Exit.isFailure(engine)) yield* Effect.logError(engine.cause);

  // Without an engine, a window would look as if Genta worked.
  const showGenta = Exit.isSuccess(engine)
    ? (yield* Effect.provideContext(makeMainWindow, engine.value)).open
    : explainNoBells;
  const run = yield* FiberSet.makeRuntime();
  const open = () => void run(showGenta);
  Electron.app.on("second-instance", (_event, argv) => {
    if (!argv.includes(START_IN_TRAY)) open();
  });
  const { tray, menu, showTrouble, readTooltip } = yield* makeTray({
    hardwareAcceleration,
    open,
    onToggleAcceleration: (item) => void run(toggleHardwareAcceleration(settingsFile, item)),
    onToggleStartAtLogin: (item) => void run(toggleStartAtLogin(settingsFile, item)),
  });
  const { warn, shown } = makeNotifications({
    open,
    onFailure: (reason) => void run(Effect.logError("The system refused a notification.", reason)),
  });
  if (Exit.isSuccess(engine)) {
    yield* Effect.forkScoped(
      Effect.provideContext(watchTroubles({ warn, show: showTrouble }), engine.value),
    );
  } else {
    showTrouble(NO_BELLS);
  }
  if (Exit.isFailure(engine) || !process.argv.includes(START_IN_TRAY)) open();
  yield* answerSmokeChecks({ engine, tray, menu, readTooltip, notifications: shown });
  yield* holdUntilQuit;
}).pipe(
  // oxlint-disable-next-line effecttsgo/strict-effect-provide -- this is the entry point
  Effect.provide(Layer.mergeAll(soundPlayerLive, NodeFileSystem.layer, NodePathService.layer)),
  Effect.scoped,
  Effect.tapCause((cause) => Effect.logError(cause)),
  Effect.onExit((exit) => Effect.sync(() => Electron.app.exit(Exit.isSuccess(exit) ? 0 : 1))),
);

Effect.runFork(main);
