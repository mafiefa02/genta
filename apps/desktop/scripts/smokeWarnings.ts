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
  senderOfNotifications,
} from "./windowsNotifications.ts";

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

const tryToRead = (what: string, read: () => string) => {
  try {
    console.log(`info: ${what}: ${read()}`);
  } catch (error) {
    console.log(`info: ${what} could not be read: ${String(error)}`);
  }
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
  savePicture("notification-before", saveScreenPicture);
  if (Date.now() >= risky.start) throw new Error("The warning came after the bell.");
  tryToRead("Windows keeps", notificationsInWindows);
  const { title, body } = atRisk(risky);
  await expectTray(app, `Genta\n${title}. ${body}`, title);
  await openMenu(app, "tray-menu-trouble");
  tryToRead("the taskbar says", namesInTaskbar);
  await hasNoWindow(app);
  console.log(
    "ok: without a window, a notification and the tray say a minute ahead that a bell has no speaker",
  );

  await sleepUntil(risky.start + 60_000);
  await expectNotification(app, lost(risky));
  savePicture("notification-after", saveScreenPicture);
  tryToRead("Windows keeps", notificationsInWindows);
  const kept = (await app.notifications()).map((each) => each.title);
  if (kept.join() !== [lost(missed), lost(risky)].map((each) => each.title).join()) {
    throw new Error(`Genta keeps the notifications ${kept.join(", ")}.`);
  }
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
  console.log("ok: the tray is normal again when the next bell rings");
};
