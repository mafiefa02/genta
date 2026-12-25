import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";
import * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";
import * as Electron from "electron";

import { SOUND_TYPES } from "../sound/soundFolder.ts";
import { makeWindowLink } from "./windowLink.ts";

/** The file window belongs to this window, so nobody can lose it behind other programs. */
const askForSound = (window: Electron.BrowserWindow) =>
  Effect.promise(() =>
    Electron.dialog.showOpenDialog(window, {
      title: "Pilih berkas suara",
      properties: ["openFile"],
      filters: [{ name: "Berkas suara", extensions: SOUND_TYPES }],
    }),
  ).pipe(Effect.map(({ filePaths: [file] }) => file ?? null));

/** Gives a function that connects a new window to `Screen`, through `preload.ts`. */
export const makeConnectWindow = Effect.gen(function* () {
  const link = yield* makeWindowLink;
  // A command outlives its window, because a user may save and close at once.
  const runCommand = yield* FiberSet.makeRuntimePromise();
  const forkUpdates = yield* FiberSet.makeRuntime();

  return (window: Electron.BrowserWindow) => {
    const { webContents } = window;
    // `mainWindow.ts` lets the main frame load nothing but Genta's own page.
    const isOwnPage = (sender: Electron.WebFrameMain | null) => sender === webContents.mainFrame;
    const closed = new AbortController();
    window.once("closed", () => {
      closed.abort();
      void runCommand(link.close);
    });
    const oneFileWindow = Semaphore.makeUnsafe(1);
    const chooseFile = oneFileWindow
      .withPermitsIfAvailable(1)(askForSound(window))
      .pipe(Effect.map(Option.getOrNull));

    webContents.ipc.handle("command", (event, message: unknown) => {
      if (!isOwnPage(event.senderFrame)) throw new Error("Only Genta's own page may command it.");
      return runCommand(link.run(message, chooseFile));
    });

    webContents.ipc.on("subscribe", ({ senderFrame, ports: [port] }) => {
      if (port === undefined || !isOwnPage(senderFrame)) return;
      const updates = forkUpdates(
        link.sendUpdates((update) => port.postMessage(update)),
        { signal: closed.signal },
      );
      port.once("close", () => updates.interruptUnsafe());
      // Without a start, the port never says that its other end closed.
      port.start();
    });
  };
});
