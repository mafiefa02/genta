import {
  addDays,
  addMinutes,
  dateOf,
  type LocalDate,
  type LocalMinute,
  timeOf,
} from "../src/bells/localTime.ts";
import { CalendarRowId, everyDay } from "../src/bells/schedule.ts";
import { openScreen, type ScreenPage } from "./screenPage.ts";
import { type App, sleepUntil } from "./smokeApp.ts";
import { expectRing, MINUTE_MS, ringBecomes, type TypedBell, waitForRoom } from "./smokeBells.ts";
import { askAboutCalendar, commandFromPage, lastUpdate, subscribePage } from "./smokeBridge.ts";
import { shows } from "./smokeOwnSounds.ts";
import { shownTime, typeIntoBell } from "./smokeScreen.ts";
import { savePictures, says } from "./smokeSoundScreen.ts";
import { SPEAKER_LAG_MS } from "./smokeSounds.ts";
import type { SpeakerMeter } from "./windowsSpeaker.ts";

// Typing a day off takes a few seconds. The first minute has no bell that opens the player.
const TIME_TO_TYPE_MS = 25_000;
// The engine looks at the clock at every full minute, and at least every five seconds.
const SEVERAL_LOOKS_MS = 15_000;

const NAME = "Perawatan mesin";
const DAY_OFF = "Hari ini libur";

/** Writes a date as a person types it, such as `25/12`. */
const typedDate = (date: LocalDate) => `${Number(date.slice(8))}/${Number(date.slice(5, 7))}`;

const expectNothing = async (app: App, minute: LocalMinute) => {
  const { rings } = await app.report(dateOf(minute));
  const update = await lastUpdate(app);
  if (update?._tag !== "Snapshot") throw new Error("The window has no snapshot.");
  const recorded = rings.filter((ring) => ring.minute === minute);
  const shown = update.snapshot.today.filter(({ time }) => time === timeOf(minute));
  if (recorded.length > 0 || shown.length > 0) {
    throw new Error(
      `A bell time of a day off has ${JSON.stringify(recorded)} in the record and ${JSON.stringify(shown)} on the screen.`,
    );
  }
  const warnings = await app.notifications();
  if (warnings.length > 0)
    throw new Error(`Genta warns on a day off: ${JSON.stringify(warnings)}.`);
};

/** Nobody should take a silence that somebody planned for a fault. */
const expectNoLoss = async (screen: ScreenPage) => {
  const said = await screen.evaluate("document.body.innerText");
  const alerts = await screen.alerts();
  if (/terlewat|gagal/i.test(said) || alerts.length > 0) {
    throw new Error(`The screen says that something went wrong on a day off: ${said}`);
  }
};

/** Two rows with bells of their own on one date. The screen never sends them, so the script does. */
const checkOverlap = async (app: App, today: LocalDate, minute: LocalMinute) => {
  const bells = everyDay(() => [{ time: timeOf(minute), name: "Bel lain", sound: null }]);
  const row = { id: CalendarRowId.make("lain"), name: "Lain", from: today, to: today, bells };
  const refused = await askAboutCalendar(app, {
    _tag: "SaveCalendar",
    calendar: { rows: [row, { ...row, id: CalendarRowId.make("ujian") }], later: null },
  });
  if (refused._tag !== "Overlapping") {
    throw new Error(`Two rows on one date ended as ${JSON.stringify(refused)}.`);
  }
};

/** Makes today a day off in the calendar, and stops at the button that applies it. */
const typeDayOff = async (screen: ScreenPage, today: LocalDate) => {
  await screen.click("button", "Kalender");
  // The run may go past midnight.
  await screen.type(/^Tanggal baru/, `${typedDate(today)}-${typedDate(addDays(today, 1))}`);
  await screen.pressEnter();
  await screen.type(/^Nama/, NAME);
};

/**
 * Lets a bell time pass on a day off that somebody typed, ends the day off, and hears the next bell.
 * Needs an open window and no live bells. Today is a day off again when it is done.
 */
export const checkCalendar = async (app: App, meter: SpeakerMeter | undefined) => {
  const start = await waitForRoom(TIME_TO_TYPE_MS);
  const now = await app.clock();
  const today = dateOf(now);
  const [silent, rung] = [addMinutes(now, 1), addMinutes(now, 2)];
  const bells = [silent, rung].map((minute) => ({
    time: timeOf(minute),
    name: "Bel biasa",
    sound: null,
  }));
  await subscribePage(app);
  await commandFromPage(app, { _tag: "SaveDraft", week: everyDay(() => bells) });
  await commandFromPage(app, { _tag: "Publish" });
  await checkOverlap(app, today, silent);

  const screen = await openScreen(app);
  await typeDayOff(screen, today);
  await says(
    screen,
    "Belum berlaku: kalender. Jika diberlakukan, 2 bel hari ini tidak akan berbunyi.",
  );
  await screen.click("button", "Berlakukan");
  await says(screen, "Sudah berlaku.");
  const applied = Date.now();
  if (applied >= start) throw new Error("The day off came after the bell.");
  await screen.find("heading", DAY_OFF);
  await shows(
    app,
    "today is a day off",
    ({ calendar, next }) =>
      calendar.today._tag === "DayOff" && next !== null && dateOf(next.minute) > addDays(today, 1),
  );
  await savePictures(app, screen, "calendar-list");
  await screen.click("button", "Tutup");
  await screen.find("button", "Akhiri libur sekarang");
  // A day off with more days says how much of it the button takes.
  await says(screen, "Termasuk besok.");
  await savePictures(app, screen, "day-off");

  await sleepUntil(start + SEVERAL_LOOKS_MS);
  if (meter?.firstSoundAfter(applied + SPEAKER_LAG_MS) !== undefined) {
    throw new Error("A day off made a sound.");
  }
  await expectNothing(app, silent);
  await expectNoLoss(screen);
  await screen.find("heading", DAY_OFF);
  console.log(
    "ok: a day off typed into the calendar lets a bell time pass in silence, and nothing calls it missed",
  );

  await screen.click("button", "Akhiri libur sekarang");
  await screen.find("heading", shownTime(rung));
  await says(
    screen,
    `“${NAME}” berakhir, termasuk hari-hari berikutnya. Bel berikutnya hari ini, ${shownTime(rung)}.`,
  );
  await savePictures(app, screen, "day-off-ended");
  if (Date.now() >= start + MINUTE_MS) throw new Error("The day off ended too late.");
  await sleepUntil(start + MINUTE_MS);
  await ringBecomes(app, rung, "rang");
  await expectRing(app, { minute: rung, status: "rang", problem: null });
  const heard = meter?.firstSoundAfter(applied + SPEAKER_LAG_MS);
  if (meter !== undefined && (heard === undefined || heard < start + MINUTE_MS)) {
    throw new Error(
      `The minute began at ${start + MINUTE_MS}, and the first sound came at ${heard}.`,
    );
  }
  await expectNothing(app, silent);
  await expectNoLoss(screen);
  console.log(
    "ok: after Akhiri libur the next bell rings, and the screen does not call the silent one missed",
  );

  await screen.click("button", "Urungkan");
  await screen.find("heading", DAY_OFF);
  await screen.find("button", "Akhiri libur sekarang");
  await shows(app, "the day off is back", ({ calendar }) => calendar.today._tag === "DayOff");
  console.log("ok: Urungkan makes today a day off again");
  screen.close();
};

/**
 * Gives the day off of `checkCalendar` bells of its own, as a person does in the calendar. A usual
 * bell in the minute of the first one has to give way to it.
 */
export const typeBellsOfToday = async (app: App, bells: ReadonlyArray<TypedBell>) => {
  const [first] = bells;
  if (first === undefined) throw new Error("There is no bell to type.");
  const usual = { time: timeOf(first.minute), name: "Bel biasa", sound: null };
  await commandFromPage(app, { _tag: "SaveDraft", week: everyDay(() => [usual]) });

  const screen = await openScreen(app);
  await screen.click("button", "Kalender");
  await screen.click("button", `Tanpa bel: ${NAME}`);
  // The bells start as a copy of the usual ones.
  await screen.find("button", `Hapus Bel biasa ${shownTime(first.minute)}`);
  if (!(await screen.isOff("button", "Berlakukan"))) {
    throw new Error("A look at the bells of a day off is one click away from ringing them.");
  }
  await says(screen, `“${NAME}” masih libur.`);
  await screen.click("button", "Hapus semua");
  for (const bell of bells) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- a person types one bell at a time
    await screen.click("button", "Tambah bel");
    // oxlint-disable-next-line eslint/no-await-in-loop -- see above
    await typeIntoBell(screen, bell);
  }
  await screen.click("button", "Berlakukan");
  await screen.find("button", `Bel khusus: ${NAME}`);
  await screen.click("button", "Tutup");
  await says(screen, `${NAME} sampai besok`);
  await screen.find("heading", shownTime(first.minute));
  await savePictures(app, screen, "other-bells");
  screen.close();
};
