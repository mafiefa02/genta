import { type LocalMinute, showTime, timeOf } from "../src/bells/localTime.ts";
import {
  type App,
  closeWindow,
  hasNoWindow,
  openPage,
  rendererEnds,
  savePicture,
  sleepUntil,
  visiblePage,
  waitFor,
} from "./smokeApp.ts";
import { openMenu } from "./smokeLogin.ts";
import { saveScreenPicture } from "./windowsLook.ts";
import {
  namesInTaskbar,
  notificationsInWindows,
  openTooltips,
  saveNotificationsPicture,
  senderOfNotifications,
} from "./windowsNotifications.ts";
import { hoverTray, leaveTray } from "./windowsTray.ts";

type DueBell = { readonly minute: LocalMinute; readonly start: number };

const shownTime = ({ minute }: DueBell) => showTime(timeOf(minute));

const SPEAKER_GONE = "Pengeras suara tidak ditemukan";

const atRisk = (bell: DueBell) => ({
  title: SPEAKER_GONE,
  body: `Bel ${shownTime(bell)} tidak akan berbunyi. Sambungkan pengeras suara ke komputer ini.`,
});
const lost = (bell: DueBell) => ({
  title: `Bel ${shownTime(bell)} terlewat.`,
  body: `${SPEAKER_GONE} saat itu.`,
});

const expectNotification = async (app: App, { title, body }: ReturnType<typeof lost>) => {
  let seen = "nothing";
  try {
    await waitFor(`the notification "${title} ${body}"`, async () => {
      const kept = await app.notifications();
      seen = JSON.stringify(kept);
      const found = kept.filter((each) => each.title === title && each.body === body);
      return found.length === 1 && found[0]?.outcome === "shown" ? true : undefined;
    });
  } catch (cause) {
    throw new Error(`Genta did not show "${title} ${body}". It has ${seen}.`, { cause });
  }
};

const expectTray = async (app: App, tooltip: string, topLine: string) => {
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

/** Windows also has these in its own list, and no others. */
const expectInWindows = (expected: ReadonlyArray<ReturnType<typeof lost>>) =>
  waitFor(`Windows to list ${expected.length} notifications of Genta`, async () => {
    const listed = notificationsInWindows().toSorted();
    const wanted = expected.map(({ title, body }) => `${title} ${body}`).toSorted();
    if (listed.join("\n") === wanted.join("\n")) return true;
    throw new Error(`Windows lists "${listed.join('", "')}".`);
  });

const ofGenta = (names: ReadonlyArray<string>) =>
  names.filter((name) => name.startsWith("Genta")).join(" / ");

/**
 * Reads what the taskbar says about the icon while the mouse is on it. Needs an icon that is not
 * behind the arrow of the taskbar. The feature file `warnings.md` has an open problem with it.
 */
const expectOnHover = async (app: App, tooltip: string, picture: string) => {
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

type Bells = {
  /** Has no speaker, and lost it too late for a warning a minute ahead. */
  readonly missed: DueBell;
  /** Has no speaker, and is the next bell when `missed` is over. */
  readonly risky: DueBell;
};

/**
 * Needs a Genta in the tray whose speaker is gone. Ends with an open window, after `risky` is lost.
 */
export const checkWarnings = async (app: App, { missed, risky }: Bells) => {
  const sender = senderOfNotifications();
  if (sender !== "Genta") throw new Error(`Windows names "${sender}" above a notification.`);

  await expectNotification(app, lost(missed));
  await expectNotification(app, atRisk(risky));
  await expectInWindows([lost(missed), atRisk(risky)]);
  if (Date.now() >= risky.start) throw new Error("The warning came after the bell.");
  const { title, body } = atRisk(risky);
  const tooltip = `Genta\n${title}. ${body}`;
  await expectTray(app, tooltip, title);
  await openMenu(app, "tray-menu-trouble");
  await expectOnHover(app, tooltip, "tray-tooltip-trouble");
  savePicture("notification-before", saveNotificationsPicture);
  await hasNoWindow(app);
  console.log(
    "ok: without a window, a notification and the tray say a minute ahead that a bell has no speaker",
  );

  await sleepUntil(risky.start + 60_000);
  await expectNotification(app, lost(risky));
  // The warning ahead is gone, because it is not true any more.
  await expectInWindows([lost(missed), lost(risky)]);
  savePicture("notification-after", saveNotificationsPicture);
  await hasNoWindow(app);
  console.log("ok: a notification says once that the bell was missed, and why");

  await app.clickNotification(lost(risky).title);
  await visiblePage(app);
  console.log("ok: a click on the notification opens the window");
};

/** Closes the window. The speaker must be back, and `next` must be the next bell. */
export const checkCalmAgain = async (app: App, { risky }: Bells, next: DueBell) => {
  const page = await openPage(app.address);
  if (page !== undefined) await closeWindow(app, page.id);
  await rendererEnds(app.pid, "the renderer to end");
  await waitFor("the tray to count both lost bells", async () => {
    const { tooltip } = await app.tray();
    return tooltip.startsWith("Genta\n2 bel ") && tooltip.includes(`terakhir ${shownTime(risky)}.`)
      ? true
      : undefined;
  });
  if (Date.now() >= next.start) throw new Error("The speaker came back too late.");
  await sleepUntil(next.start);
  await expectCalmTray(app);
  await expectOnHover(app, "Genta", "tray-tooltip");
  console.log("ok: the tray is normal again when the next bell rings");
};
