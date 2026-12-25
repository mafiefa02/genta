import * as Effect from "effect/Effect";
import * as Electron from "electron";

/**
 * Chromium starts to listen for a new Windows time zone when it loads its first page, and then
 * listens until Genta quits. Without this page, a Genta that started in the tray would ring in the
 * old zone.
 */
export const followTimeZone = Effect.acquireUseRelease(
  Effect.sync(() => new Electron.BrowserWindow({ show: false, webPreferences: { sandbox: true } })),
  (window) => Effect.promise(() => window.loadURL("about:blank")),
  (window) => Effect.sync(() => window.destroy()),
).pipe(Effect.catchCause((cause) => Effect.logError(cause)));
