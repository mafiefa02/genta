import * as Electron from "electron";

import type { Complaint } from "./screen/problems.ts";

// Windows keeps this many notifications of one app in its list.
const KEPT_BY_WINDOWS = 20;

type Shown = {
  readonly notification: Electron.Notification;
  /** What the system made of it. `asked` until it answers. */
  outcome: "asked" | "shown" | "failed";
};

type Options = {
  readonly open: () => void;
  readonly onFailure: (reason: string) => void;
};

/** Shows warnings as notifications of the system. A click on one opens Genta. */
export const makeNotifications = ({
  open,
  onFailure,
}: Options): {
  readonly warn: (warning: Complaint) => () => void;
  readonly shown: ReadonlyArray<Readonly<Shown>>;
} => {
  // Electron takes a notification away when nothing refers to it any more.
  const shown: Array<Shown> = [];
  // A notification of an earlier run can still be in the list of Windows.
  if (process.platform === "win32") Electron.Notification.handleActivation(open);

  const warn = ({ title, detail }: Complaint) => {
    // Whoever has the window in front reads it there.
    if (Electron.BrowserWindow.getFocusedWindow() !== null) return () => {};
    // The sound of Windows would come out of the speaker that rings the bells.
    const notification = new Electron.Notification({ title, body: detail, silent: true });
    const entry: Shown = { notification, outcome: "asked" };
    notification.on("click", open);
    notification.on("show", () => {
      entry.outcome = "shown";
    });
    notification.on("failed", (_event, reason) => {
      entry.outcome = "failed";
      onFailure(reason);
    });
    shown.push(entry);
    if (shown.length > KEPT_BY_WINDOWS) shown.shift();
    notification.show();
    return () => {
      const place = shown.indexOf(entry);
      if (place !== -1) shown.splice(place, 1);
      notification.close();
    };
  };

  return { warn, shown };
};
