import * as Effect from "effect/Effect";
import * as Electron from "electron";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Electron takes plain Node paths.
import * as NodePath from "node:path";

import { type Complaint, tooltipOf } from "./screen/problems.ts";
import { canStartAtLogin, startsAtLogin } from "./startAtLogin.ts";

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
      const tray = new Electron.Tray(trayIcon());
      const { menu, showTrouble: showInMenu } = makeMenu(options);
      let tooltip = tooltipOf(null);
      tray.setToolTip(tooltip);
      /**
       * The one place where the tray learns that something is wrong, or that nothing is. An icon for
       * "something is wrong" goes here too, with `tray.setImage`.
       */
      const showTrouble = (trouble: Complaint | null) => {
        tooltip = tooltipOf(trouble);
        tray.setToolTip(tooltip);
        showInMenu(trouble);
      };
      tray.setContextMenu(menu);
      tray.on("click", options.open);
      // Electron sets a tooltip and never gives it back.
      return { tray, menu, showTrouble, readTooltip: () => tooltip };
    }),
    ({ tray }) => Effect.sync(() => tray.destroy()),
  );
