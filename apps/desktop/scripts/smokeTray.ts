import * as NodeTimersPromises from "node:timers/promises";

import type { TrayState } from "../src/screen/problems.ts";
import { type App, isWindows, savePicture, waitFor } from "./smokeApp.ts";
import { saveScreenPicture, switchTaskbar } from "./windowsLook.ts";
import { namesInTaskbar, openTooltips } from "./windowsNotifications.ts";
import { colorsOfTray, hoverTray, leaveTray, showTrayIcon } from "./windowsTray.ts";

/** Asks Genta what it gave to Windows. */
export const expectTray = async (app: App, tooltip: string, topLine: string) => {
  let seen = "nothing";
  try {
    await waitFor(`the tray to say "${tooltip}"`, async () => {
      const tray = await app.tray();
      seen = JSON.stringify(tray);
      return tray.tooltip === tooltip && tray.items[0]?.label === topLine ? true : undefined;
    });
  } catch (cause) {
    throw new Error(`The tray does not say "${tooltip}". It has ${seen}.`, { cause });
  }
};

export const expectCalmTray = (app: App) => expectTray(app, "Genta", "Buka Genta");

/** The color of the tile in each drawing of `build/tray`. */
const TILES = { working: "1b73cf", silent: "7c8186", wrong: "d4373a" } as const satisfies Record<
  TrayState["icon"],
  string
>;
// The smallest drawing has 256 pixels, and its tile more than this in each state.
const TILE_PIXELS = 80;

/**
 * Reads the icon from the pixels of the taskbar, light and dark, and saves both. The drawing in the
 * tile is for a person to judge.
 */
export const checkTrayIcon = async (app: App, icon: TrayState["icon"]) => {
  if (!isWindows) return;
  showTrayIcon();
  leaveTray();
  for (const theme of ["light", "dark"] as const) {
    const restore = switchTaskbar(theme);
    try {
      // oxlint-disable-next-line eslint/no-await-in-loop -- the computer has one taskbar
      await waitFor(`the ${icon} icon on the ${theme} taskbar`, async () => {
        const colors = colorsOfTray(app.pid);
        const shown = Object.entries(TILES).filter(([, tile]) => (colors.get(tile) ?? 0) > 0);
        if (shown.length === 1 && (colors.get(TILES[icon]) ?? 0) >= TILE_PIXELS) return true;
        throw new Error(`The taskbar has ${JSON.stringify([...colors])}.`);
      });
      // The taskbar fades from one color to the other.
      // oxlint-disable-next-line eslint/no-await-in-loop -- see above
      await NodeTimersPromises.setTimeout(1000);
      savePicture(`tray-${icon}-${theme}`, saveScreenPicture);
    } finally {
      restore();
    }
  }
  console.log(`ok: the taskbar shows the ${icon} icon, on light and on dark`);
};

const ofGenta = (names: ReadonlyArray<string>) =>
  names.filter((name) => name.startsWith("Genta")).join(" / ");

/**
 * Reads what the taskbar says about the icon while the mouse is on it. Needs an icon that is not
 * behind the arrow of the taskbar. The feature file `warnings.md` has an open problem with it.
 */
// Temporary, so that one run shows every problem.
export const hoverFailures: Array<unknown> = [];
export const expectOnHover = async (app: App, tooltip: string, picture: string) => {
  try {
    await readOnHover(app, tooltip, picture);
  } catch (error) {
    console.log("FAILED:", error);
    hoverFailures.push(error);
  }
};

const readOnHover = async (app: App, tooltip: string, picture: string) => {
  const wanted = tooltip.replace("\n", " ");
  leaveTray();
  console.log(`info: before the mouse is there, the taskbar says "${ofGenta(namesInTaskbar())}"`);
  await waitFor(`the taskbar to say "${tooltip}" to the mouse`, async () => {
    leaveTray();
    hoverTray(app.pid);
    savePicture(picture, saveScreenPicture);
    const open = openTooltips();
    const names = namesInTaskbar();
    const seen = `the tooltip "${ofGenta(open)}" and the name "${ofGenta(names)}"`;
    // An open tooltip is what a person sees, so its text counts and not the name.
    const says = ofGenta(open) === "" ? names : open;
    if (!says.includes(wanted)) throw new Error(`The tray icon has ${seen}.`);
    console.log(`info: under the mouse, the tray icon has ${seen}`);
    return true;
  });
  leaveTray();
};
