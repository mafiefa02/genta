import * as Effect from "effect/Effect";
import * as Electron from "electron";

/**
 * Not `dialog.showErrorBox`. That one holds the main process until someone closes it, and no bell
 * rings in that time.
 */
export const showProblem = Effect.fn("showProblem")(
  (problem: { readonly message: string; readonly detail?: string }) =>
    Effect.promise(() =>
      Electron.dialog.showMessageBox({
        type: "error",
        title: "Genta",
        buttons: ["OK"],
        ...problem,
      }),
    ),
);
