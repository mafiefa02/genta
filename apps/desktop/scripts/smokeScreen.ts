import * as Schema from "effect/Schema";
import * as NodeFS from "node:fs";
import * as NodeTimersPromises from "node:timers/promises";

import { addMinutes, dateOf, type LocalMinute, timeOf, weekdayOf } from "../src/bells/localTime.ts";
import type { Snapshot } from "../src/screen/contract.ts";
import { PAGE_BACKGROUND } from "../src/pageBackground.ts";
import { MUTED_TODAY, VOLUME_ZERO } from "../src/screen/problems.ts";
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
import { checkTrayIcon, expectCalmTray, expectOnHover, expectTray } from "./smokeTray.ts";
import { saveWindowPicture, switchTheme, type Theme } from "./windowsLook.ts";
import type { SpeakerMeter } from "./windowsSpeaker.ts";

// The bells and their pictures have to be ready before the first of them.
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

export const shownSnapshot = (app: App, what: string, holds: (snapshot: Snapshot) => boolean) =>
  waitFor(`the window to hear that ${what}`, async () => {
    const update = await lastUpdate(app);
    return update?._tag === "Snapshot" && holds(update.snapshot) ? update.snapshot : undefined;
  });

type NamedBell = { readonly minute: LocalMinute; readonly name: string };
type DueBell = NamedBell & { readonly start: number };

export const shownTime = (minute: LocalMinute) => timeOf(minute).replace(":", ".");

const Row = Schema.Struct({
  html: Schema.String,
  /** The texts of its columns: the time, the name, and often what happened to it. */
  words: Schema.Array(Schema.String),
  color: Schema.String,
  hasMark: Schema.Boolean,
});
const decodeRows = Schema.decodeSync(Schema.fromJsonString(Schema.Array(Row)));

/** How a bell looks in the list. */
const rowOf = (screen: ScreenPage, { minute, name }: NamedBell) =>
  waitFor(`the ${name} bell in the list`, async () => {
    const rows = decodeRows(
      await screen.evaluate(
        `JSON.stringify([...document.querySelectorAll("li")]
           .filter((row) => ${JSON.stringify([shownTime(minute), name])}
             .every((text) => row.innerText.includes(text)))
           .map((row) => ({
             html: row.outerHTML,
             words: [...row.children].map((each) => each.innerText.trim()).filter((each) => each !== ""),
             color: getComputedStyle(row).color,
             hasMark: row.querySelector("svg, [role=img]") !== null,
           })))`,
      ),
    );
    return rows.length === 1 ? rows[0] : undefined;
  });

/** Waits until the last column of a bell has this text, or until it has none. */
const rowSays = (screen: ScreenPage, bell: NamedBell, status: string | null) => {
  const wanted = [shownTime(bell.minute), bell.name, ...(status === null ? [] : [status])];
  return waitFor(`the list to say "${wanted.join(" ")}"`, async () => {
    const row = await rowOf(screen, bell);
    return row.words.join("\n") === wanted.join("\n") ? row : undefined;
  });
};

const statusOf = ({ today }: Snapshot, { minute, name }: NamedBell) =>
  today.find((bell) => bell.time === timeOf(minute) && bell.name === name)?.status;

/** Remembers how a bell looks now. The result waits until it has another status and another look. */
const watchRow = async (app: App, screen: ScreenPage, bell: NamedBell) => {
  const { html: before } = await rowOf(screen, bell);
  return async (status: string) => {
    await shownSnapshot(app, `${bell.name} is ${status}`, (now) => statusOf(now, bell) === status);
    await waitFor(`the list to show that ${bell.name} is ${status}`, async () =>
      (await rowOf(screen, bell)).html === before ? undefined : true,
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

const nextBells = async (app: App) => {
  const now = await app.clock();
  const nextStart = (Math.floor(Date.now() / MINUTE_MS) + 1) * MINUTE_MS;
  const wait = nextStart - Date.now() < TIME_TO_TYPE_MS ? 1 : 0;
  const bell = (place: number, name: string): DueBell => ({
    minute: addMinutes(now, 1 + wait + place),
    start: nextStart + (wait + place) * MINUTE_MS,
    name,
  });
  const bells = {
    past: { minute: addMinutes(now, -1), name: "Apel" },
    rung: bell(0, "Mulai"),
    muted: bell(1, "Jeda"),
    silent: bell(2, "Lanjut"),
    kept: bell(3, "Selesai"),
  };
  const { past, rung, muted, silent, kept } = bells;
  const isToday = ({ minute }: NamedBell) => dateOf(minute) === dateOf(now);
  const tomorrow = [rung, muted, silent, kept].find((each) => !isToday(each));
  if (tomorrow === undefined && isToday(past)) return bells;
  // The list shows one day, and a mute ends at midnight.
  console.log(`It is ${now}. The bells need one day, so they wait for the next minute that fits.`);
  await sleepUntil(tomorrow?.start ?? nextStart);
  return nextBells(app);
};

export const dayName = (minute: LocalMinute) =>
  new Intl.DateTimeFormat("id-ID", { weekday: "long", timeZone: "UTC" }).format(
    new Date(`${dateOf(minute)}T00:00:00Z`),
  );

export const typeIntoBell = async (screen: ScreenPage, { minute, name }: NamedBell) => {
  await screen.type(/^Jam/, shownTime(minute));
  await screen.pressEnter();
  await screen.type(/^Nama bel/, name);
};

/** Needs a new bell whose empty time has the focus, and a day that it would be saved for. */
const checkEmptyTime = async (app: App, screen: ScreenPage) => {
  const asked = "Isi jam bel ini.";
  await screen.type(/^Jam bel baru/, "");
  if ((await screen.alerts()).length > 0) throw new Error("The footer asks before anyone typed.");
  await screen.pressEnter();
  await waitFor(`the footer to say "${asked}"`, async () =>
    (await screen.alerts()).includes(asked) ? true : undefined,
  );
  await screen.type(/^Jam bel baru/, "");
  // Longer than Genta takes to save and to send the news.
  await NodeTimersPromises.setTimeout(2000);
  await shownSnapshot(app, "nothing was saved", ({ draft, live }) =>
    [draft, live].every((week) => Object.values(week).every((bells) => bells.length === 0)),
  );
  console.log("ok: Enter in an empty time makes the footer ask for it, and saves nothing");
};

/** Every sentence of the screen that denies bells starts like this. */
const DENIAL = /tidak ada bel|belum ada bel/i;

/**
 * Watches every change of the page for a sentence that denies the bells of today. It starts when the
 * editor closes, because no bell is live before that.
 */
const watchDenials = async (screen: ScreenPage) => {
  await screen.evaluate(`(() => {
    const seen = { looks: 0, denials: [] };
    const look = () => {
      if (document.querySelector('[aria-label="Ubah bel"]') !== null) return;
      seen.looks += 1;
      const said = document.body.innerText.split("\\n").find((line) => ${DENIAL}.test(line));
      if (said !== undefined) seen.denials.push(said);
    };
    look();
    new MutationObserver(look).observe(document.body, { subtree: true, childList: true, characterData: true });
    globalThis.denials = seen;
    return "watching";
  })()`);
  return async () => {
    const seen = await screen.evaluate(
      `[globalThis.denials.looks > 1 ? "watched" : "blind", ...new Set(globalThis.denials.denials)].join(", ")`,
    );
    if (seen !== "watched") throw new Error(`The screen denied the bells of today: ${seen}.`);
  };
};

const VOLUME = /^Volume/;

/** Turns the volume down before the bell `silent`, and leaves it there. `kept` comes later. */
export const checkVolumeZero = async (
  app: App,
  screen: ScreenPage,
  { silent, kept }: { readonly silent: DueBell; readonly kept: NamedBell },
) => {
  await screen.drag(VOLUME, "lowest");
  await shownSnapshot(app, "the volume is 0", ({ volume }) => volume === 0);
  if (Date.now() >= silent.start) throw new Error("The volume reached 0 too late.");
  await screen.find("heading", VOLUME_ZERO);
  if (!(await screen.isOff("button", "Bunyikan bel"))) {
    throw new Error("Bunyikan bel can be clicked at volume 0.");
  }
  await rowSays(screen, kept, "Senyap");
  await sleepUntil(silent.start);
  await ringBecomes(app, silent.minute, "muted");
  await expectRing(app, { minute: silent.minute, status: "muted", problem: null });
  await shownSnapshot(app, "volume 0 silenced a bell", (now) => statusOf(now, silent) === "muted");
  await rowSays(screen, silent, "Senyap");
  await expectTray(app, `Genta\n${VOLUME_ZERO}`, "Buka Genta");
  await showBothThemes(app, screen, "volume-0");
};

/**
 * Does with the screen what a person does with it on the first day. Needs an open window and no
 * bells, and leaves the window open.
 */
export const checkScreen = async (app: App, meter: SpeakerMeter | undefined) => {
  let screen = await openScreen(app);
  await subscribePage(app);
  await checkRingByHand(screen, meter);

  const { past, rung, muted, silent, kept } = await nextBells(app);
  const typed = [past, rung, muted, silent, kept];
  await screen.click("button", "Tambah bel");
  await screen.click("button", dayName(rung.minute));
  await screen.click("button", "Tambah bel");
  await checkEmptyTime(app, screen);
  await typeIntoBell(screen, past);
  for (const bell of [rung, muted, silent, kept]) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- a person types one bell at a time
    await screen.click("button", "Tambah bel");
    // oxlint-disable-next-line eslint/no-await-in-loop -- see above
    await typeIntoBell(screen, bell);
  }
  await showBothThemes(app, screen, "editing");
  const expectNoDenial = await watchDenials(screen);
  const published = Date.now();
  await screen.click("button", "Berlakukan");
  await screen.find("button", "Ubah");

  const coming = await rowSays(screen, muted, null);
  const quiet = await rowSays(screen, past, null);
  if (quiet.hasMark || quiet.color === coming.color) {
    throw new Error(`The bell of a time that was over does not look quiet: ${quiet.html}`);
  }
  await rowSays(screen, rung, "Berikutnya");
  const snapshot = await shownSnapshot(
    app,
    `${rung.name} is coming`,
    (now) => statusOf(now, rung) === "coming",
  );
  if (statusOf(snapshot, past) !== undefined) {
    throw new Error("Genta counts a bell that was added after its time.");
  }
  await showBothThemes(app, screen, "first-day");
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
  await rowSays(screen, past, null);
  await expectNoDenial();
  console.log(
    "ok: on the first day, a bell whose time is over stays in the list without a mark, and the screen never says that today has no bells",
  );
  await showBothThemes(app, screen, "normal");

  const mutedBecomes = await watchRow(app, screen, muted);
  const mutedAt = Date.now();
  await screen.click("button", "Senyapkan hari ini");
  await screen.find("button", "Batalkan senyap");
  if (Date.now() >= muted.start) throw new Error("The mute came too late.");
  await sleepUntil(muted.start);
  await mutedBecomes("muted");
  await expectTray(app, `Genta\n${MUTED_TODAY}`, "Buka Genta");
  await checkTrayIcon(app, "silent");
  await expectOnHover(app, `Genta\n${MUTED_TODAY}`, "tray-tooltip-silent");
  await sleepUntil(muted.start + 40_000);
  await screen.click("button", "Batalkan senyap");
  await screen.find("button", "Senyapkan hari ini");
  await shownSnapshot(app, "the day is not muted", (now) => !now.muted);
  await rowSays(screen, silent, "Berikutnya");

  const loweredAt = Date.now();
  await checkVolumeZero(app, screen, { silent, kept });

  await screen.click("button", "Ubah");
  await screen.click("button", new RegExp(`^Hapus ${kept.name}`));
  const day = weekdayOf(dateOf(kept.minute));
  await shownSnapshot(
    app,
    "the draft lost a bell",
    ({ draft, live }) =>
      draft[day].length === typed.length - 1 && live[day].length === typed.length,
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

  await sleepUntil(silent.start + 40_000);
  const early = meter?.firstSoundAfter(loweredAt);
  if (early !== undefined) throw new Error(`Volume 0 began at ${loweredAt}, a sound at ${early}.`);
  await screen.drag(VOLUME, "highest");
  await shownSnapshot(app, "the volume is 100", ({ volume }) => volume === 100);
  if (Date.now() >= kept.start) throw new Error("The volume went up too late.");
  if (await screen.isOff("button", "Bunyikan bel")) {
    throw new Error("Bunyikan bel stays disabled after volume 0.");
  }
  await rowSays(screen, silent, "Senyap");
  await rowSays(screen, kept, "Berikutnya");
  await expectCalmTray(app);
  console.log("ok: the tray says that the day is muted or the volume is 0, until neither is true");
  const keptBecomes = await watchRow(app, screen, kept);
  await sleepUntil(kept.start);
  await ringBecomes(app, kept.minute, "rang");
  const next = meter?.firstSoundAfter(mutedAt);
  if (meter !== undefined && (next === undefined || next < kept.start)) {
    throw new Error(
      `No bell should sound until ${kept.start}, and the next sound came at ${next}.`,
    );
  }
  await keptBecomes("rang");
  await expectRing(app, { minute: muted.minute, status: "muted", problem: null });
  await expectRing(app, { minute: silent.minute, status: "muted", problem: null });
  console.log("ok: a bell of a muted day is silent, and the list shows it");
  console.log(
    "ok: at volume 0 a bell is silent, the list and the record show it, and no bell can be rung by hand",
  );
  console.log("ok: the next bell rings after the mute has ended and the volume went up");

  const { rings } = await app.report(dateOf(rung.minute));
  const record = rings.map(({ minute, name }) => `${minute} ${name}`).join(", ");
  const due = [rung, muted, silent, kept].map(({ minute, name }) => `${minute} ${name}`).join(", ");
  if (record !== due) throw new Error(`Genta recorded ${record}, and the bells due were ${due}.`);
  await screen.click("button", "Buang");
  await screen.find("button", "Ubah");
  if (!(await screen.lacks("button", "Lanjutkan")))
    throw new Error("The dropped edit still waits.");
  console.log("ok: a waiting edit changes nothing that rings, and the screen can drop it");
  screen.close();
};

const SPEAKER_GONE = /pengeras suara/i;
const PANEL = `getComputedStyle(document.querySelector('[aria-label="Sekarang"]')).backgroundColor`;

/** Needs an open window and no speaker. Gives the check for when the speaker is back. */
export const checkSpeakerGone = async (app: App) => {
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
