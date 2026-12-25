import * as NodeTimersPromises from "node:timers/promises";

import { addDays, addMinutes, dateOf, type LocalMinute, timeOf } from "../src/bells/localTime.ts";
import { CalendarRowId, everyDay, NO_DATES } from "../src/bells/schedule.ts";
import { type App, sleepUntil } from "./smokeApp.ts";
import { expectRing, MINUTE_MS, ringBecomes } from "./smokeBells.ts";
import {
  askAboutCalendar,
  calendarCommand,
  commandFromPage,
  lastUpdate,
  subscribePage,
} from "./smokeBridge.ts";
import { shows } from "./smokeOwnSounds.ts";
import { SPEAKER_LAG_MS } from "./smokeSounds.ts";
import type { SpeakerMeter } from "./windowsSpeaker.ts";

// Publishing takes a moment. The first minute has no bell that opens the player.
const HEAD_START_MS = 8000;
// The engine looks at the clock at every full minute, and at least every five seconds.
const SEVERAL_LOOKS_MS = 15_000;

const DAY_OFF = CalendarRowId.make("perawatan");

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

/**
 * Lets a bell time pass on a day off, ends the day off, and hears the next bell. Needs an open window
 * and no live bells, and leaves the same. `checkBells` rings a date with bells of its own.
 */
export const checkCalendar = async (app: App, meter: SpeakerMeter | undefined) => {
  const left = MINUTE_MS - (Date.now() % MINUTE_MS);
  if (left < HEAD_START_MS) await NodeTimersPromises.setTimeout(left + 100);
  const start = Math.ceil(Date.now() / MINUTE_MS) * MINUTE_MS;
  const now = await app.clock();
  const today = dateOf(now);
  const [silent, rung] = [addMinutes(now, 1), addMinutes(now, 2)];
  const bells = [silent, rung].map((minute) => ({
    time: timeOf(minute),
    name: "Bel biasa",
    sound: null,
  }));
  const row = {
    id: DAY_OFF,
    name: "Perawatan mesin",
    from: today,
    // The run may go past midnight.
    to: addDays(today, 1),
    bells: null,
  };
  await subscribePage(app);
  await commandFromPage(app, { _tag: "SaveDraft", week: everyDay(() => bells) });

  const other = { ...row, id: CalendarRowId.make("lain"), bells: everyDay(() => bells) };
  const clash = [other, { ...other, id: CalendarRowId.make("ujian") }];
  const refused = await askAboutCalendar(app, {
    _tag: "SaveCalendar",
    calendar: { rows: clash, later: null },
  });
  if (refused._tag !== "Overlapping") {
    throw new Error(`Two rows on one date ended as ${JSON.stringify(refused)}.`);
  }
  await calendarCommand(app, { _tag: "SaveCalendar", calendar: { rows: [row], later: null } });
  await commandFromPage(app, { _tag: "Publish" });
  const published = Date.now();
  if (published >= start) throw new Error("The day off came after the bell.");
  await shows(
    app,
    "today is a day off",
    ({ calendar, next }) =>
      calendar.today._tag === "DayOff" && next !== null && dateOf(next.minute) > row.to,
  );

  await sleepUntil(start + SEVERAL_LOOKS_MS);
  if (meter?.firstSoundAfter(published + SPEAKER_LAG_MS) !== undefined) {
    throw new Error("A day off made a sound.");
  }
  await expectNothing(app, silent);
  console.log("ok: on a day off, a bell time passes in silence, without a record or a warning");

  await calendarCommand(app, { _tag: "EndRow", id: DAY_OFF });
  await shows(
    app,
    "the day off has ended",
    ({ calendar, next }) => calendar.today._tag === "Usual" && next?.minute === rung,
  );
  await sleepUntil(start + MINUTE_MS);
  await ringBecomes(app, rung, "rang");
  await expectRing(app, { minute: rung, status: "rang", problem: null });
  const heard = meter?.firstSoundAfter(published + SPEAKER_LAG_MS);
  if (meter !== undefined && (heard === undefined || heard < start + MINUTE_MS)) {
    throw new Error(
      `The minute began at ${start + MINUTE_MS}, and the first sound came at ${heard}.`,
    );
  }
  await expectNothing(app, silent);
  console.log(
    "ok: after an early end of the day off, the next bell rings, and the last is not missed",
  );

  await calendarCommand(app, { _tag: "UndoEnd" });
  await shows(app, "the day off is back", ({ calendar }) => calendar.today._tag === "DayOff");
  console.log("ok: the day off comes back when its end is undone");

  await calendarCommand(app, { _tag: "SaveCalendar", calendar: NO_DATES });
  await commandFromPage(app, { _tag: "SaveDraft", week: everyDay(() => []) });
  await commandFromPage(app, { _tag: "Publish" });
};
