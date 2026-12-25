import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Electron from "electron";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Electron takes plain Node paths.
import * as NodePath from "node:path";

import { PAGE_BACKGROUND } from "./pageBackground.ts";
import { makeConnectWindow } from "./screen/connectWindow.ts";

class PageLoadError extends Schema.TaggedError<PageLoadError>()("PageLoadError", {
  cause: Schema.Defect(),
}) {}

const page = Electron.app.isPackaged
  ? NodePath.join(__dirname, "../ui/index.html")
  : NodePath.join(__dirname, "../../ui/dist/index.html");

const background = () =>
  PAGE_BACKGROUND[Electron.nativeTheme.shouldUseDarkColors ? "dark" : "light"];

const createWindow = () => {
  const window = new Electron.BrowserWindow({
    title: "Genta",
    width: 960,
    height: 680,
    minWidth: 800,
    minHeight: 560,
    show: false,
    backgroundColor: background(),
    webPreferences: {
      preload: NodePath.join(__dirname, "screen/preload.cjs"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  window.once("ready-to-show", () => window.show());
  const followTheme = () => window.setBackgroundColor(background());
  Electron.nativeTheme.on("updated", followTheme);
  window.once("closed", () => Electron.nativeTheme.off("updated", followTheme));
  // A normal close takes a moment, and an "open" in that moment would focus a dying window.
  // Destroying it leaves no moment between open and gone, and frees the renderer for certain.
  window.on("close", (event) => {
    event.preventDefault();
    window.destroy();
  });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event) => event.preventDefault());
  return window;
};

export const makeMainWindow = Effect.gen(function* () {
  const connect = yield* makeConnectWindow;
  const devUrl = yield* Config.option(Config.String("GENTA_UI_DEV_URL"));
  let current: Electron.BrowserWindow | undefined;
  yield* Effect.addFinalizer(() => Effect.sync(() => current?.destroy()));

  const load = Effect.fn("loadPage")((window: Electron.BrowserWindow) =>
    Effect.tryPromise({
      try: () => (Option.isSome(devUrl) ? window.loadURL(devUrl.value) : window.loadFile(page)),
      catch: (cause) => new PageLoadError({ cause }),
    }).pipe(
      // Closing the window early also fails its load.
      Effect.catchTags({
        PageLoadError: (error) => (window.isDestroyed() ? Effect.void : Effect.logError(error)),
      }),
    ),
  );

  const open = Effect.suspend(() => {
    if (current !== undefined) {
      if (current.isMinimized()) current.restore();
      current.show();
      current.focus();
      return Effect.void;
    }
    const window = createWindow();
    current = window;
    connect(window);
    window.once("closed", () => {
      current = undefined;
    });
    return load(window);
  });
  return { open };
});
