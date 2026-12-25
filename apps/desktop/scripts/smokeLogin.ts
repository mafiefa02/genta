import * as NodeTimersPromises from "node:timers/promises";

import { type App, executable, waitFor } from "./smokeApp.ts";
import { disableLoginEntry, readLoginEntry } from "./windowsLogin.ts";
import { rightClickTray } from "./windowsTray.ts";

const LABEL = "Jalankan saat Windows dimulai";

const readCheckbox = async (app: App) => {
  const { items, timesOpened } = await app.trayMenu();
  const item = items.find(({ label }) => label === LABEL);
  if (item === undefined) throw new Error(`The tray menu has no "${LABEL}".`);
  return { checked: item.checked, timesOpened };
};

const expectCheckbox = async (app: App, checked: boolean) => {
  if ((await readCheckbox(app)).checked !== checked) {
    const { command, approved } = readLoginEntry();
    throw new Error(
      `The checkbox is ${checked ? "off" : "on"}. The entry is ${command} (${approved}).`,
    );
  }
};

/** Windows can refuse to bring Genta to the front, and Electron then opens no menu. */
const openMenu = async (app: App) => {
  const { timesOpened } = await readCheckbox(app);
  await waitFor("the tray menu to open after a right click", async () => {
    rightClickTray(app.pid);
    await NodeTimersPromises.setTimeout(500);
    return (await readCheckbox(app)).timesOpened > timesOpened ? true : undefined;
  });
};

const clickCheckbox = async (app: App, wanted: boolean) => {
  await app.clickTray(LABEL);
  await waitFor(`the login entry to turn ${wanted ? "on" : "off"}`, async () => {
    const { command, approved } = readLoginEntry();
    return (command !== null) === wanted && approved === null ? true : undefined;
  });
  await expectCheckbox(app, wanted);
};

export const checkFirstEntry = async (app: App) => {
  const { command, approved } = readLoginEntry();
  const expected = `"${executable}" --start-in-tray`;
  if (command?.toLowerCase() !== expected.toLowerCase() || approved !== null) {
    throw new Error(`The login entry is ${command} (${approved}), not ${expected}.`);
  }
  // Nobody has opened the menu yet.
  await expectCheckbox(app, true);
  await clickCheckbox(app, false);
  console.log("ok: the first run adds the login entry, and the checkbox removes it");
};

export const checkEntryStaysAway = async (app: App) => {
  if (readLoginEntry().command !== null) throw new Error("A restart brought the login entry back.");
  await expectCheckbox(app, false);
  await clickCheckbox(app, true);
  console.log("ok: the entry stays away after a restart, and the checkbox brings it back");
};

/** Turns the entry off while Genta runs. `checkDisabledEntry` looks again after a restart. */
export const disableEntry = async (app: App) => {
  await expectCheckbox(app, true);
  disableLoginEntry();
  await openMenu(app);
  await expectCheckbox(app, false);
  console.log(
    "ok: a right click on the tray icon opens the menu, which then has the true checkbox",
  );
  return readLoginEntry();
};

export const checkDisabledEntry = async (
  app: App,
  disabled: Awaited<ReturnType<typeof disableEntry>>,
) => {
  const { command, approved } = readLoginEntry();
  if (command !== disabled.command || approved !== disabled.approved) {
    throw new Error(`Genta changed a disabled login entry to ${command} (${approved}).`);
  }
  await expectCheckbox(app, false);
  await clickCheckbox(app, true);
  console.log(`ok: an entry that Task Manager turned off (${approved}) stays off until a click`);
};
