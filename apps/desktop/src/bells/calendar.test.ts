import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

import {
  bell,
  calendarOf,
  dayOff,
  JAKARTA,
  makeComputer,
  MONDAY,
  otherBells,
  publish,
  save,
  TUESDAY,
  WEDNESDAY,
} from "../computer.testkit.ts";
import { BellEngine } from "./bellEngine.ts";
import { LocalDate } from "./localTime.ts";
import { RingRecord } from "./ringRecord.ts";
import { everyDay } from "./schedule.ts";
import { Volume } from "./soundPlayer.ts";

const SUNDAY = "2027-01-17";
const THURSDAY = "2027-01-21";

/** The rings of these dates as lines, such as `2027-01-18 06:45 rang`. */
const record = Effect.fnUntraced(function* (...dates: ReadonlyArray<string>) {
  const { day } = yield* RingRecord;
  const days = yield* Effect.forEach(dates, (date) => day(LocalDate.make(date)));
  return days.flatMap(({ rings }) => rings.map(({ minute, status }) => `${minute} ${status}`));
});

const coming = Effect.fnUntraced(function* (date: string) {
  const { coming: bells } = yield* (yield* RingRecord).day(LocalDate.make(date));
  return bells.map(({ minute, name }) => `${minute.slice(11)} ${name}`);
});

const next = Effect.gen(function* () {
  const { next: bellAhead } = yield* (yield* RingRecord).overview;
  return bellAhead && `${bellAhead.minute} ${bellAhead.name}`;
});

/** One usual bell on every day, and another one for other weeks. */
const USUAL = everyDay(() => [bell("06:45", "Biasa", "biasa.mp3")]);
const OTHER = everyDay(() => [bell("06:47", "Lain", "lain.mp3")]);

layer(NodeServices.layer)("the calendar", (it) => {
  /** Lets the clock run through 06:44 to 06:49 on each date, with a sleep in between. */
  const runMornings = Effect.fnUntraced(function* (
    setWallClock: (text: string) => Effect.Effect<void>,
    dates: ReadonlyArray<string>,
  ) {
    yield* Effect.forEach(dates, (date) =>
      Effect.andThen(setWallClock(`${date} 06:44`), TestClock.adjust("5 minutes")),
    );
  });

  it.effect("rings nothing on a day off, records nothing, and opens no window", () =>
    Effect.gen(function* () {
      const { computer, runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${MONDAY} 06:40`);
      yield* Effect.gen(function* () {
        yield* publish(USUAL, null, calendarOf([dayOff(TUESDAY)]));
        yield* runMornings(setWallClock, [MONDAY, TUESDAY, WEDNESDAY]);
        assert.deepStrictEqual(computer.heard, [
          `${MONDAY} 06:45 biasa.mp3`,
          `${WEDNESDAY} 06:45 biasa.mp3`,
        ]);
        assert.deepStrictEqual(computer.warmed, [`${MONDAY} 06:44`, `${WEDNESDAY} 06:44`]);
        assert.deepStrictEqual(yield* record(MONDAY, TUESDAY, WEDNESDAY), [
          `${MONDAY} 06:45 rang`,
          `${WEDNESDAY} 06:45 rang`,
        ]);
      }).pipe(runGenta);
    }),
  );

  it.effect("follows a stretch from its first to its last day, with a day off inside it", () =>
    Effect.gen(function* () {
      const { computer, runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${SUNDAY} 06:40`);
      const calendar = calendarOf([
        otherBells(`${MONDAY}/${WEDNESDAY}`, OTHER, "Jam Ramadan"),
        dayOff(TUESDAY, "Cuti bersama"),
        dayOff("2027-01-22/2027-01-23", "Libur Lebaran"),
      ]);
      const dates = [SUNDAY, MONDAY, TUESDAY, WEDNESDAY, THURSDAY, "2027-01-22", "2027-01-23"];
      yield* Effect.gen(function* () {
        yield* publish(USUAL, null, calendar);
        yield* runMornings(setWallClock, [...dates, "2027-01-24"]);
        assert.deepStrictEqual(computer.heard, [
          `${SUNDAY} 06:45 biasa.mp3`,
          `${MONDAY} 06:47 lain.mp3`,
          `${WEDNESDAY} 06:47 lain.mp3`,
          `${THURSDAY} 06:45 biasa.mp3`,
          "2027-01-24 06:45 biasa.mp3",
        ]);
        assert.lengthOf(yield* record(...dates, "2027-01-24"), 5);
      }).pipe(runGenta);
    }),
  );

  it.effect("rings on one date that has no usual bells, by the weekday of that date", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, "2027-01-23 06:44");
      yield* Effect.gen(function* () {
        const bells = { friday: [bell("06:45", "Jumat")], saturday: [bell("06:46", "Sabtu")] };
        const calendar = calendarOf([otherBells("2027-01-23", bells, "Sabtu masuk")]);
        yield* publish({ monday: [bell("06:45")] }, null, calendar);
        yield* TestClock.adjust("5 minutes");
        assert.deepStrictEqual(computer.heard, ["2027-01-23 06:46 built-in"]);
        assert.deepStrictEqual(yield* record("2027-01-23"), ["2027-01-23 06:46 rang"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("gives the bells of a stretch the usual sound, and keeps their own", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      yield* Effect.gen(function* () {
        const bells = { monday: [bell("06:45"), bell("06:46", "Doa", "doa.mp3")] };
        const usualSound = bell("06:45", "Masuk", "lonceng.mp3").sound;
        yield* publish(
          USUAL,
          usualSound === ":shipped" ? null : usualSound,
          calendarOf([otherBells(MONDAY, bells)]),
        );
        yield* TestClock.adjust("4 minutes");
        assert.deepStrictEqual(computer.heard, [
          `${MONDAY} 06:45 lonceng.mp3`,
          `${MONDAY} 06:46 doa.mp3`,
        ]);
      }).pipe(runGenta);
    }),
  );

  it.effect("starts the later week on its date, with nobody pressing anything", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 23:58`);
      yield* Effect.gen(function* () {
        const usual = everyDay(() => [bell("23:59", "Lama"), bell("00:00", "Lama")]);
        const later = { from: TUESDAY, bells: everyDay(() => [bell("00:01", "Baru")]) };
        yield* publish(usual, null, calendarOf([], later));
        yield* TestClock.adjust("5 minutes");
        assert.deepStrictEqual(computer.heard, [
          `${MONDAY} 23:59 built-in`,
          `${TUESDAY} 00:01 built-in`,
        ]);
      }).pipe(runGenta);
    }),
  );

  it.effect("records the days when the computer was off by what each of them was", () =>
    Effect.gen(function* () {
      const { computer, runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${MONDAY} 07:00`);
      const later = { from: "2027-01-23", bells: everyDay(() => [bell("06:50", "Baru")]) };
      const calendar = calendarOf(
        [dayOff(TUESDAY), otherBells("2027-01-20/2027-01-21", OTHER)],
        later,
      );
      yield* publish(USUAL, null, calendar).pipe(runGenta);

      yield* setWallClock("2027-01-24 07:00");
      yield* Effect.gen(function* () {
        // A publish right after the start still catches up under the old plan.
        yield* publish({}, null);
        assert.deepStrictEqual(
          yield* record(
            MONDAY,
            TUESDAY,
            WEDNESDAY,
            THURSDAY,
            "2027-01-22",
            "2027-01-23",
            "2027-01-24",
          ),
          [
            `${WEDNESDAY} 06:47 missed`,
            `${THURSDAY} 06:47 missed`,
            "2027-01-22 06:45 missed",
            "2027-01-23 06:50 missed",
            "2027-01-24 06:50 missed",
          ],
        );
        yield* TestClock.adjust("5 minutes");
        assert.deepStrictEqual(computer.heard, []);
      }).pipe(runGenta);
    }),
  );

  it.effect("turns the rest of today into a day off and back, and keeps what rang", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      const bells = {
        monday: [bell("06:45", "Satu"), bell("06:47", "Dua"), bell("06:50", "Tiga")],
      };
      yield* Effect.gen(function* () {
        yield* publish(bells);
        yield* TestClock.adjust("80 seconds");
        yield* publish(bells, null, calendarOf([dayOff(MONDAY)]));
        assert.deepStrictEqual(yield* coming(MONDAY), []);
        yield* TestClock.adjust("2 minutes");
        assert.deepStrictEqual(yield* record(MONDAY), [`${MONDAY} 06:45 rang`]);
        yield* publish(bells);
        assert.deepStrictEqual(yield* coming(MONDAY), ["06:50 Tiga"]);
        yield* TestClock.adjust("4 minutes");
        assert.lengthOf(computer.heard, 2);
        assert.deepStrictEqual(yield* record(MONDAY), [
          `${MONDAY} 06:45 rang`,
          `${MONDAY} 06:50 rang`,
        ]);
      }).pipe(runGenta);
    }),
  );

  it.effect("rings on when a day off is published in the minute of a bell", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      computer.speaker = false;
      yield* Effect.gen(function* () {
        yield* publish(USUAL);
        yield* TestClock.adjust("65 seconds");
        yield* publish(USUAL, null, calendarOf([dayOff(MONDAY)]));
        computer.speaker = true;
        yield* TestClock.adjust("1 minute");
        assert.deepStrictEqual(computer.heard, [`${MONDAY} 06:45 biasa.mp3`]);
        assert.deepStrictEqual(yield* record(MONDAY), [`${MONDAY} 06:45 rang`]);
      }).pipe(runGenta);
    }),
  );

  it.effect("follows the new week today when its first date is the date of the publish", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      yield* Effect.gen(function* () {
        yield* publish(USUAL);
        yield* TestClock.adjust("80 seconds");
        const bells = everyDay(() => [bell("06:30", "Baru"), bell("06:47", "Baru", "baru.mp3")]);
        yield* publish(USUAL, null, calendarOf([], { from: MONDAY, bells }));
        yield* TestClock.adjust("4 minutes");
        assert.deepStrictEqual(computer.heard, [
          `${MONDAY} 06:45 biasa.mp3`,
          `${MONDAY} 06:47 baru.mp3`,
        ]);
        assert.deepStrictEqual(yield* record(MONDAY), [
          `${MONDAY} 06:45 rang`,
          `${MONDAY} 06:47 rang`,
        ]);
      }).pipe(runGenta);
    }),
  );

  it.effect("gives each date its own bells when the clock goes back over the first day", () =>
    Effect.gen(function* () {
      const { computer, runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${TUESDAY} 06:46`);
      yield* Effect.gen(function* () {
        yield* publish(USUAL, null, calendarOf([otherBells(`${TUESDAY}/${WEDNESDAY}`, OTHER)]));
        yield* TestClock.adjust("3 minutes");
        yield* runMornings(setWallClock, [MONDAY, TUESDAY]);
        assert.deepStrictEqual(computer.heard, [
          `${TUESDAY} 06:47 lain.mp3`,
          `${MONDAY} 06:45 biasa.mp3`,
        ]);
        assert.deepStrictEqual(yield* record(MONDAY, TUESDAY), [
          `${MONDAY} 06:45 rang`,
          `${TUESDAY} 06:47 rang`,
        ]);
      }).pipe(runGenta);
    }),
  );

  it.effect("goes back to the old week when the clock passed a later start by mistake", () =>
    Effect.gen(function* () {
      const { computer, runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${MONDAY} 06:40`);
      yield* Effect.gen(function* () {
        yield* publish(USUAL, null, calendarOf([], { from: WEDNESDAY, bells: OTHER }));
        yield* setWallClock(`${THURSDAY} 06:50`);
        yield* TestClock.adjust("10 seconds");
        assert.deepStrictEqual(yield* record(TUESDAY, WEDNESDAY), [
          `${TUESDAY} 06:45 missed`,
          `${WEDNESDAY} 06:47 missed`,
        ]);
        yield* runMornings(setWallClock, [MONDAY, TUESDAY, WEDNESDAY]);
        assert.deepStrictEqual(computer.heard, [
          `${MONDAY} 06:45 biasa.mp3`,
          `${TUESDAY} 06:45 biasa.mp3`,
          `${WEDNESDAY} 06:47 lain.mp3`,
        ]);
      }).pipe(runGenta);
    }),
  );

  it.effect("ends and begins a day off at midnight", () =>
    Effect.gen(function* () {
      const { computer, runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${MONDAY} 23:58`);
      const usual = everyDay(() => [bell("00:00", "Awal"), bell("23:59", "Akhir")]);
      yield* Effect.gen(function* () {
        yield* publish(usual, null, calendarOf([dayOff(TUESDAY)]));
        yield* TestClock.adjust("3 minutes");
        yield* setWallClock(`${TUESDAY} 23:58`);
        yield* TestClock.adjust("3 minutes");
        assert.deepStrictEqual(computer.heard, [
          `${MONDAY} 23:59 built-in`,
          `${WEDNESDAY} 00:00 built-in`,
        ]);
        assert.deepStrictEqual(computer.warmed, [`${MONDAY} 23:58`, `${TUESDAY} 23:59`]);
      }).pipe(runGenta);
    }),
  );

  it.effect("invents no missed bell on a past day off that a later publish leaves out", () =>
    Effect.gen(function* () {
      const { runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${MONDAY} 07:00`);
      yield* Effect.gen(function* () {
        yield* publish(USUAL, null, calendarOf([dayOff(`${TUESDAY}/${WEDNESDAY}`)]));
        yield* setWallClock(`${WEDNESDAY} 07:00`);
        yield* publish(USUAL);
        yield* setWallClock(`${MONDAY} 12:00`);
        yield* TestClock.adjust("10 seconds");
        yield* setWallClock(`${THURSDAY} 07:00`);
        yield* TestClock.adjust("10 seconds");
        assert.deepStrictEqual(yield* record(TUESDAY, THURSDAY), [`${THURSDAY} 06:45 missed`]);
      }).pipe(runGenta);
    }),
  );

  it.effect("changes nothing that rings while a calendar is only saved", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      yield* Effect.gen(function* () {
        yield* publish(USUAL);
        yield* save(USUAL, null, calendarOf([dayOff(MONDAY)], { from: MONDAY, bells: OTHER }));
        yield* TestClock.adjust("5 minutes");
        assert.deepStrictEqual(computer.heard, [`${MONDAY} 06:45 biasa.mp3`]);
      }).pipe(runGenta);
    }),
  );

  it.effect("mutes the bells of a stretch by day and by volume, and not those of a day off", () =>
    Effect.gen(function* () {
      const { computer, runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      const calendar = calendarOf([otherBells(`${MONDAY}/${TUESDAY}`, OTHER), dayOff(WEDNESDAY)]);
      yield* Effect.gen(function* () {
        const { setMuted } = yield* BellEngine;
        const { setVolume } = yield* RingRecord;
        yield* publish(USUAL, null, calendar);
        yield* setMuted(true);
        yield* TestClock.adjust("5 minutes");
        yield* setWallClock(`${TUESDAY} 06:44`);
        yield* setVolume(Volume.make(0));
        yield* TestClock.adjust("5 minutes");
        yield* setWallClock(`${WEDNESDAY} 06:44`);
        yield* setMuted(true);
        yield* TestClock.adjust("5 minutes");
        assert.deepStrictEqual(computer.heard, []);
        assert.deepStrictEqual(yield* record(MONDAY, TUESDAY, WEDNESDAY), [
          `${MONDAY} 06:47 muted`,
          `${TUESDAY} 06:47 muted`,
        ]);
      }).pipe(runGenta);
    }),
  );

  it.effect("rings by hand on a day off", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      yield* Effect.gen(function* () {
        yield* publish(USUAL, null, calendarOf([dayOff(MONDAY)]));
        const engine = yield* BellEngine;
        yield* engine.ringNow;
        assert.isTrue(yield* engine.sounding);
        yield* engine.stop;
        assert.deepStrictEqual(computer.heard, [`${MONDAY} 06:44 built-in`]);
        assert.deepStrictEqual(yield* record(MONDAY), []);
      }).pipe(runGenta);
    }),
  );

  it.effect("finds the next bell behind a long shutdown, and none behind a year", () =>
    Effect.gen(function* () {
      const { runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 07:00`);
      yield* Effect.gen(function* () {
        yield* publish(USUAL, null, calendarOf([dayOff(`${TUESDAY}/2027-06-30`)]));
        assert.strictEqual(yield* next, "2027-07-01 06:45 Biasa");
        yield* publish(USUAL, null, calendarOf([dayOff(`${TUESDAY}/2028-01-18`)]));
        assert.strictEqual(yield* next, "2028-01-19 06:45 Biasa");
        yield* publish(USUAL, null, calendarOf([dayOff(`${TUESDAY}/2028-01-19`)]));
        assert.isNull(yield* next);
      }).pipe(runGenta);
    }),
  );
});
