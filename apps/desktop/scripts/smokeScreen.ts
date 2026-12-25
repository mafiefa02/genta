import * as NodeFS from "node:fs";
import * as NodeTimersPromises from "node:timers/promises";

import { addMinutes, dateOf, type LocalMinute, timeOf, weekdayOf } from "../src/bells/localTime.ts";
import type { Snapshot } from "../src/screen/contract.ts";
import { PAGE_BACKGROUND } from "../src/pageBackground.ts";
import { openScreen, type ScreenPage } from "./screenPage.ts";
import {
  type App,
  closeWindow,
  isWindows,
  launchAgain,
  rendererEnds,
  savePicture,
  sleepUntil,
  waitFor,
} from "./smokeApp.ts";
import { expectRing, MINUTE_MS, ringBecomes } from "./smokeBells.ts";
import { lastUpdate, subscribePage } from "./smokeBridge.ts";
import { BELL_MS, SPEAKER_LAG_MS } from "./smokeSounds.ts";
import { saveWindowPicture, switchTheme, type Theme } from "./windowsLook.ts";
import type { SpeakerMeter } from "./windowsSpeaker.ts";

// Three bells and their pictures have to be ready before the first of them.
const TIME_TO_TYPE_MS = 40_000;

const showTheme = async (app: App, screen: ScreenPage, state: string, theme: Theme) => {
  await waitFor(`the ${theme} page background`, async () =>
    (await screen.pageBackground()) === PAGE_BACKGROUND[theme] ? true : undefined,
  );
  const picture = await screen.picture();
  savePicture(`${state}-${theme}`, (file) => NodeFS.writeFileSync(file, picture));
  // On a Mac the page only pretends the theme, and the window knows nothing of it.
  if (!isWindows) return;
  savePicture(`${state}-${theme}-window`, (file) => saveWindowPicture(app.pid, file));
  await waitFor(`the ${theme} background of the window behind the page`, async () =>
    (await screen.windowBackground()) === PAGE_BACKGROUND[theme] ? true : undefined,
  );
};

/** Shows a state in light and dark. On a Mac only the page changes, because someone works on it. */
const showBothThemes = async (app: App, screen: ScreenPage, state: string) => {
  for (const theme of ["light", "dark"] as const) {
    const restore = isWindows ? switchTheme(theme) : undefined;
    try {
      // oxlint-disable-next-line eslint/no-await-in-loop -- the computer has one theme at a time
      if (!isWindows) await screen.pretendTheme(theme);
      // oxlint-disable-next-line eslint/no-await-in-loop -- see above
      await showTheme(app, screen, state, theme);
    } finally {
      restore?.();
    }
  }
};

export const checkFirstRun = async (app: App) => {
  const screen = await openScreen(app);
  await screen.find("heading", "Belum ada bel");
  await screen.find("button", "Tambah bel");
  const rows = await screen.evaluate(`String(document.querySelectorAll("li").length)`);
  if (rows !== "0") throw new Error(`The first run shows ${rows} bells.`);
  console.log("ok: the first run shows that there are no bells yet, and no data");
  await showBothThemes(app, screen, "first-run");
  console.log(
    `ok: the page follows ${isWindows ? "Windows" : "the wish"} for light or dark, and has the background of the window`,
  );
  screen.close();
};

const shownSnapshot = (app: App, what: string, holds: (snapshot: Snapshot) => boolean) =>
  waitFor(`the window to hear that ${what}`, async () => {
    const update = await lastUpdate(app);
    return update?._tag === "Snapshot" && holds(update.snapshot) ? update.snapshot : undefined;
  });

type NamedBell = { readonly minute: LocalMinute; readonly start: number; readonly name: string };

const shownTime = (minute: LocalMinute) => timeOf(minute).replace(":", ".");

/** The look of a bell in the list. It changes with the status, and its words may be rewritten. */
const rowOf = (screen: ScreenPage, { minute, name }: NamedBell) =>
  waitFor(`the ${name} bell in the list`, async () => {
    const row = await screen.evaluate(
      `[...document.querySelectorAll("li")]
         .filter((row) => ${JSON.stringify([shownTime(minute), name])}
           .every((text) => row.innerText.includes(text)))
         .map((row) => row.outerHTML).join("")`,
    );
    return row === "" ? undefined : row;
  });

const statusOf = ({ today }: Snapshot, { minute, name }: NamedBell) =>
  today.find((bell) => bell.time === timeOf(minute) && bell.name === name)?.status;

/** Remembers how a bell looks now. The result waits until it has another status and another look. */
const watchRow = async (app: App, screen: ScreenPage, bell: NamedBell) => {
  const before = await rowOf(screen, bell);
  return async (status: string) => {
    await shownSnapshot(app, `${bell.name} is ${status}`, (now) => statusOf(now, bell) === status);
    await waitFor(`the list to show that ${bell.name} is ${status}`, async () =>
      (await rowOf(screen, bell)) === before ? undefined : true,
    );
  };
};

const checkRingByHand = async (screen: ScreenPage, meter: SpeakerMeter | undefined) => {
  const pressed = Date.now();
  await screen.click("button", "Bunyikan bel");
  await screen.find("button", "Hentikan bel");
  await NodeTimersPromises.setTimeout(1500);
  if (meter !== undefined && meter.firstSoundAfter(pressed) === undefined) {
    throw new Error("Bunyikan bel made no sound.");
  }
  await screen.click("button", "Hentikan bel");
  await screen.find("button", "Bunyikan bel");
  const stopped = Date.now();
  await NodeTimersPromises.setTimeout(2000);
  if (stopped + SPEAKER_LAG_MS > pressed + BELL_MS) {
    throw new Error("The bell may have ended before the button stopped it.");
  }
  if (meter?.firstSoundAfter(stopped + SPEAKER_LAG_MS) !== undefined) {
    throw new Error("Hentikan bel did not silence the speaker.");
  }
  console.log("ok: the button rings a bell by hand, turns into a stop, and the stop silences it");
};

const nextBells = async (app: App): Promise<readonly [NamedBell, NamedBell, NamedBell]> => {
  const now = await app.clock();
  const nextStart = (Math.floor(Date.now() / MINUTE_MS) + 1) * MINUTE_MS;
  const wait = nextStart - Date.now() < TIME_TO_TYPE_MS ? 1 : 0;
  const bell = (place: number, name: string) => ({
    minute: addMinutes(now, 1 + wait + place),
    start: nextStart + (wait + place) * MINUTE_MS,
    name,
  });
  const bells = [bell(0, "Mulai"), bell(1, "Jeda"), bell(2, "Selesai")] as const;
  const tomorrow = bells.find(({ minute }) => dateOf(minute) !== dateOf(now));
  if (tomorrow === undefined) return bells;
  // The list shows one day, and a mute ends at midnight.
  console.log(`It is ${now}. The three bells need one day, so they wait for the next.`);
  await sleepUntil(tomorrow.start);
  return nextBells(app);
};

const dayName = (minute: LocalMinute) =>
  new Intl.DateTimeFormat("id-ID", { weekday: "long", timeZone: "UTC" }).format(
    new Date(`${dateOf(minute)}T00:00:00Z`),
  );

const typeBell = async (screen: ScreenPage, { minute, name }: NamedBell) => {
  await screen.click("button", "Tambah bel");
  await screen.type(/^Jam/, shownTime(minute));
  await screen.pressEnter();
  await screen.type(/^Nama bel/, name);
};

/**
 * Does with the screen what a person does with it on the first day. Needs an open window and no
 * bells, and leaves the window open.
 */
export const checkScreen = async (app: App, meter: SpeakerMeter | undefined) => {
  let screen = await openScreen(app);
  await subscribePage(app);
  await checkRingByHand(screen, meter);

  const [rung, muted, kept] = await nextBells(app);
  for (const bell of [rung, muted, kept]) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- a person types one bell at a time
    await typeBell(screen, bell);
  }
  await screen.click("button", dayName(rung.minute));
  await showBothThemes(app, screen, "editing");
  const published = Date.now();
  await screen.click("button", "Berlakukan");
  await screen.find("button", "Ubah");
  const rungBecomes = await watchRow(app, screen, rung);
  if (Date.now() >= rung.start) throw new Error("The bells were ready too late.");

  await sleepUntil(rung.start);
  await ringBecomes(app, rung.minute, "rang");
  await expectRing(app, { minute: rung.minute, status: "rang", problem: null });
  const heard = meter?.firstSoundAfter(published);
  if (meter !== undefined && (heard === undefined || heard < rung.start)) {
    throw new Error(`The minute began at ${rung.start}, and the first sound came at ${heard}.`);
  }
  await rungBecomes("rang");
  console.log("ok: a bell typed into the screen rings in its minute, and the list shows it");
  await showBothThemes(app, screen, "normal");

  const mutedBecomes = await watchRow(app, screen, muted);
  const mutedAt = Date.now();
  await screen.click("button", "Senyapkan hari ini");
  await screen.find("button", "Batalkan senyap");
  if (Date.now() >= muted.start) throw new Error("The mute came too late.");
  await sleepUntil(muted.start);
  await mutedBecomes("muted");

  await screen.click("button", "Ubah");
  await screen.click("button", new RegExp(`^Hapus ${kept.name}`));
  const day = weekdayOf(dateOf(kept.minute));
  await shownSnapshot(app, "the draft lost a bell", ({ draft, live }) =>
    [draft, live].every((week, place) => week[day].length === 2 + place),
  );
  screen.close();
  await closeWindow(app, screen.pageId);
  await rendererEnds(app.pid, "the renderer to end");
  await launchAgain(app);
  screen = await openScreen(app);
  await subscribePage(app);
  await screen.find("button", "Lanjutkan");
  await rowOf(screen, kept);
  console.log("ok: an edit survives a closed window, and the screen says that it waits");

  await sleepUntil(muted.start + 40_000);
  await screen.click("button", "Batalkan senyap");
  await screen.find("button", "Senyapkan hari ini");
  if (Date.now() >= kept.start) throw new Error("The mute ended too late.");
  const keptBecomes = await watchRow(app, screen, kept);
  await sleepUntil(kept.start);
  await ringBecomes(app, kept.minute, "rang");
  const next = meter?.firstSoundAfter(mutedAt);
  if (meter !== undefined && (next === undefined || next < kept.start)) {
    throw new Error(`The day was muted until ${kept.start}, and the next sound came at ${next}.`);
  }
  await keptBecomes("rang");
  await expectRing(app, { minute: muted.minute, status: "muted", problem: null });
  console.log("ok: a muted bell is silent, the list shows it, and the bell after the mute rings");

  const { rings } = await app.report(dateOf(rung.minute));
  const record = rings.map(({ minute, name }) => `${minute} ${name}`).join(", ");
  const live = [rung, muted, kept].map(({ minute, name }) => `${minute} ${name}`).join(", ");
  if (record !== live) throw new Error(`Genta rang ${record}, and the live bells were ${live}.`);
  await screen.click("button", "Buang");
  await screen.find("button", "Ubah");
  if (!(await screen.lacks("button", "Lanjutkan")))
    throw new Error("The dropped edit still waits.");
  console.log("ok: a waiting edit changes nothing that rings, and the screen can drop it");
  screen.close();
};

const SPEAKER_GONE = /pengeras suara/i;
const PANEL = `getComputedStyle(document.querySelector('[aria-label="Sekarang"]')).backgroundColor`;

/** Needs a Genta in the tray whose speaker is gone. Gives the check for when it is back. */
export const checkSpeakerGone = async (app: App) => {
  await launchAgain(app);
  const screen = await openScreen(app);
  await subscribePage(app);
  await shownSnapshot(app, "the speaker is gone", ({ speaker }) => speaker === "absent");
  await screen.find("heading", SPEAKER_GONE);
  const red = await screen.evaluate(PANEL);
  await showBothThemes(app, screen, "no-speaker");
  console.log("ok: the screen says that the speaker is gone");

  return async () => {
    await shownSnapshot(app, "the speaker is back", ({ speaker }) => speaker === "present");
    await waitFor("the red panel to go away", async () =>
      (await screen.lacks("heading", SPEAKER_GONE)) && (await screen.evaluate(PANEL)) !== red
        ? true
        : undefined,
    );
    console.log("ok: the red panel goes away when the speaker is back");
    screen.close();
  };
};
