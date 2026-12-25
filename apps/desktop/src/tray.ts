import * as Effect from "effect/Effect";
import * as Electron from "electron";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Electron takes plain Node paths.
import * as NodePath from "node:path";

import { type Complaint, tooltipOf, type TrayState } from "./screen/problems.ts";
import { canStartAtLogin, startsAtLogin } from "./startAtLogin.ts";

/** Windows picks the size from the `.ico`, and macOS finds the `@2x` picture beside the `.png`. */
const pictureOf = (icon: TrayState["icon"]) =>
  NodePath.join(
    __dirname,
    "../build/tray",
    `${icon}.${process.platform === "win32" ? "ico" : "png"}`,
  );

type TrayOptions = {
  readonly hardwareAcceleration: boolean;
  readonly open: () => void;
  readonly onToggleAcceleration: (item: Electron.MenuItem) => void;
  readonly onToggleStartAtLogin: (item: Electron.MenuItem) => void;
};

const makeMenu = (options: TrayOptions) => {
  // Clicking the problem opens the window, which says more about it.
  const trouble = new Electron.MenuItem({ label: "", visible: false, click: options.open });
  const belowTrouble = new Electron.MenuItem({ type: "separator", visible: false });
  const startAtLogin = new Electron.MenuItem({
    label: "Jalankan saat Windows dimulai",
    type: "checkbox",
    visible: canStartAtLogin,
    checked: canStartAtLogin && startsAtLogin(),
    click: options.onToggleStartAtLogin,
  });
  const menu = Electron.Menu.buildFromTemplate([
    trouble,
    belowTrouble,
    { label: "Buka Genta", click: options.open },
    startAtLogin,
    // In the tray, because a broken graphics driver can leave the window blank.
    {
      label: "Akselerasi grafis",
      type: "checkbox",
      checked: options.hardwareAcceleration,
      click: options.onToggleAcceleration,
    },
    { type: "separator" },
    { label: "Keluar", click: () => Electron.app.quit() },
  ]);
  if (canStartAtLogin) {
    // Task Manager can turn the entry off while Genta runs.
    menu.on("menu-will-show", () => {
      startAtLogin.checked = startsAtLogin();
    });
  }
  const showTrouble = (complaint: Complaint | null) => {
    trouble.label = complaint?.title ?? "";
    trouble.visible = complaint !== null;
    belowTrouble.visible = complaint !== null;
  };
  return { menu, showTrouble };
};

export const makeTray = (options: TrayOptions) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const { menu, showTrouble } = makeMenu(options);
      let state: TrayState = { icon: "working" };
      const tray = new Electron.Tray(pictureOf(state.icon));
      tray.setToolTip(tooltipOf(state));
      /** The one place where the tray learns how Genta is. */
      const show = (next: TrayState) => {
        if (next.icon !== state.icon) tray.setImage(pictureOf(next.icon));
        state = next;
        tray.setToolTip(tooltipOf(state));
        showTrouble(state.icon === "wrong" ? state.trouble : null);
      };
      tray.setContextMenu(menu);
      tray.on("click", options.open);
      // Electron sets a tooltip and never gives it back.
      return { tray, menu, show, readTooltip: () => tooltipOf(state) };
    }),
    ({ tray }) => Effect.sync(() => tray.destroy()),
  );
