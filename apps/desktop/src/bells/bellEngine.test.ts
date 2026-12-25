import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, layer } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Logger from "effect/Logger";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import {
  bell,
  JAKARTA,
  makeComputer,
  MONDAY,
  publish,
  save,
  TUESDAY,
} from "../computer.testkit.ts";
import { BellEngine } from "./bellEngine.ts";
import { addDays, LocalDate } from "./localTime.ts";
import { RingRecord } from "./ringRecord.ts";
import { Volume } from "./soundPlayer.ts";

/** The rings of a date as the screens show them, such as `06:45 rang`. */
const rings = Effect.fnUntraced(function* (date: string) {
  const day = yield* (yield* RingRecord).day(LocalDate.make(date));
  return day.rings.map(({ minute, status, problem }) =>
    [minute.slice(11), status, ...(problem === null ? [] : [problem])].join(" "),
  );
});

const coming = Effect.fnUntraced(function* (date: string) {
  const day = yield* (yield* RingRecord).day(LocalDate.make(date));
  return day.coming.map(({ minute }) => minute.slice(11));
});

const mute = Effect.fnUntraced(function* (muted: boolean) {
  yield* (yield* BellEngine).setMuted(muted);
});

const setVolume = Effect.fnUntraced(function* (volume: number) {
  yield* (yield* RingRecord).setVolume(Volume.make(volume));
});

const SCHOOL_DAYS = {
  monday: [bell("06:45")],
  tuesday: [bell("06:45")],
  wednesday: [bell("06:45")],
  thursday: [bell("06:45")],
};

layer(NodeServices.layer)("BellEngine", (it) => {
  it.effect.each(["Asia/Jakarta", "Asia/Makassar", "Asia/Jayapura"])(
    "rings an early bell on its own weekday for a whole week in %s",
    (zone) =>
      Effect.gen(function* () {
        const { computer, runGentaOn, setWallClock } = yield* makeComputer(zone, `${MONDAY} 00:00`);
        yield* Effect.gen(function* () {
          yield* publish({
            monday: [bell("06:45", "Upacara", "senin.mp3")],
            tuesday: [bell("06:45", "Masuk", "selasa.mp3")],
            friday: [bell("06:45", "Masuk", "jumat.mp3"), bell("06:46", "Senam", "senam.mp3")],
            sunday: [bell("06:45", "Pramuka", "minggu.mp3")],
          });
          const dates = Arr.makeBy(8, (days) => addDays(LocalDate.make(MONDAY), days));
          // The computer sleeps between the mornings. A bell on a wrong day would show in the record
          // as missed.
          yield* Effect.forEach(dates, (date) =>
            Effect.andThen(setWallClock(`${date} 06:44`), TestClock.adjust("3 minutes")),
          );
          assert.deepStrictEqual(computer.heard, [
            "2027-01-18 06:45 senin.mp3",
            "2027-01-19 06:45 selasa.mp3",
            "2027-01-22 06:45 jumat.mp3",
            "2027-01-22 06:46 senam.mp3",
            "2027-01-24 06:45 minggu.mp3",
            "2027-01-25 06:45 senin.mp3",
          ]);
          assert.deepStrictEqual(yield* Effect.forEach(dates, rings), [
            ["06:45 rang"],
            ["06:45 rang"],
            [],
            [],
            ["06:45 rang", "06:46 rang"],
            [],
            ["06:45 rang"],
            ["06:45 rang"],
          ]);
        }).pipe(runGentaOn(":memory:"));
      }),
  );

  it.effect("changes the weekday at midnight", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 23:58`);
      yield* Effect.gen(function* () {
        yield* publish({ monday: [bell("23:59")], tuesday: [bell("00:00")] });
        yield* TestClock.adjust("3 minutes");
        assert.deepStrictEqual(computer.heard, [
          `${MONDAY} 23:59 built-in`,
          `${TUESDAY} 00:00 built-in`,
        ]);
      }).pipe(runGenta);
    }),
  );

  it.effect("records a bell as missed when the clock jumps over it", () =>
    Effect.gen(function* () {
      const { computer, runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${MONDAY} 06:40`);
      yield* Effect.gen(function* () {
        yield* publish(SCHOOL_DAYS);
        yield* setWallClock(`${MONDAY} 06:46`);
        yield* TestClock.adjust("1 minute");
        assert.deepStrictEqual(computer.heard, []);
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 missed"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("rings when the computer wakes within the minute of the bell", () =>
    Effect.gen(function* () {
      const { computer, runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${MONDAY} 06:40`);
      yield* Effect.gen(function* () {
        yield* publish(SCHOOL_DAYS);
        yield* setWallClock(`${MONDAY} 06:45:30`);
        yield* TestClock.adjust("1 minute");
        assert.deepStrictEqual(computer.heard, [`${MONDAY} 06:45 built-in`]);
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 rang"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("does not ring again when the clock is set back after a bell rang", () =>
    Effect.gen(function* () {
      const { computer, runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      yield* Effect.gen(function* () {
        yield* publish(SCHOOL_DAYS);
        yield* TestClock.adjust("2 minutes");
        yield* setWallClock(`${MONDAY} 06:44`);
        yield* TestClock.adjust("10 seconds");
        assert.deepStrictEqual(yield* coming(MONDAY), []);
        yield* TestClock.adjust("3 minutes");
        assert.deepStrictEqual(computer.heard, [`${MONDAY} 06:45 built-in`]);
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 rang"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("rings a missed bell when the clock is set back before it", () =>
    Effect.gen(function* () {
      const { computer, runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${MONDAY} 06:40`);
      yield* Effect.gen(function* () {
        yield* publish(SCHOOL_DAYS);
        yield* setWallClock(`${MONDAY} 06:50`);
        yield* TestClock.adjust("10 seconds");
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 missed"]);

        yield* setWallClock(`${MONDAY} 06:44`);
        yield* TestClock.adjust("10 seconds");
        assert.deepStrictEqual(yield* rings(MONDAY), []);
        assert.deepStrictEqual(yield* coming(MONDAY), ["06:45"]);
        yield* TestClock.adjust("2 minutes");
        assert.deepStrictEqual(computer.heard, [`${MONDAY} 06:45 built-in`]);
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 rang"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("rings tomorrow's bells after the clock was a day ahead", () =>
    Effect.gen(function* () {
      const { computer, runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${MONDAY} 06:40`);
      yield* Effect.gen(function* () {
        yield* publish(SCHOOL_DAYS);
        yield* setWallClock(`${TUESDAY} 06:50`);
        yield* TestClock.adjust("1 minute");
        yield* setWallClock(`${MONDAY} 06:42`);
        yield* TestClock.adjust("5 minutes");
        yield* setWallClock(`${TUESDAY} 06:42`);
        yield* TestClock.adjust("5 minutes");
        assert.deepStrictEqual(computer.heard, [
          `${MONDAY} 06:45 built-in`,
          `${TUESDAY} 06:45 built-in`,
        ]);
      }).pipe(runGenta);
    }),
  );

  it.effect("keeps the record when an empty battery sets the clock back by years", () =>
    Effect.gen(function* () {
      const { runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${MONDAY} 06:40`);
      yield* Effect.gen(function* () {
        yield* publish({ monday: [bell("06:45")], tuesday: [bell("06:45")] });
        yield* setWallClock(`${MONDAY} 06:50`);
        yield* TestClock.adjust("10 seconds");
        yield* publish({ monday: [bell("06:30")], tuesday: [bell("06:30")] });
      }).pipe(runGenta);

      yield* setWallClock("2009-01-01 00:00");
      yield* Effect.gen(function* () {
        yield* TestClock.adjust("1 minute");
        yield* setWallClock(`${TUESDAY} 07:00`);
        yield* TestClock.adjust("10 seconds");
        assert.deepStrictEqual(yield* rings("2027-01-12"), []);
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 missed"]);
        assert.deepStrictEqual(yield* rings(TUESDAY), ["06:30 missed"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("keeps the record when an empty battery gives every start the same wrong date", () =>
    Effect.gen(function* () {
      const { runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${MONDAY} 06:40`);
      yield* Effect.gen(function* () {
        yield* publish(SCHOOL_DAYS);
        yield* setWallClock(`${MONDAY} 06:50`);
        yield* TestClock.adjust("10 seconds");
      }).pipe(runGenta);

      yield* setWallClock("2009-01-01 00:00");
      yield* TestClock.adjust("5 minutes").pipe(runGenta);
      yield* setWallClock("2009-01-01 00:00");
      yield* Effect.gen(function* () {
        yield* TestClock.adjust("1 minute");
        yield* setWallClock(`${TUESDAY} 07:00`);
        yield* TestClock.adjust("10 seconds");
        assert.deepStrictEqual(yield* rings("2027-01-14"), []);
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 missed"]);
        assert.deepStrictEqual(yield* rings(TUESDAY), ["06:45 missed"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("rings the new week when a wrong date comes again after a publish", () =>
    Effect.gen(function* () {
      const { computer, runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${MONDAY} 06:40`);
      // 1 January 2009 was a Thursday.
      yield* publish({ thursday: [bell("06:45", "Lama", "lama.mp3")] }).pipe(runGenta);

      computer.speaker = false;
      yield* setWallClock("2009-01-01 06:44");
      yield* TestClock.adjust("3 minutes").pipe(runGenta);
      yield* setWallClock(`${MONDAY} 07:00`);
      yield* publish({ thursday: [bell("06:45", "Baru", "baru.mp3")] }).pipe(runGenta);

      computer.speaker = true;
      yield* setWallClock("2009-01-01 06:44");
      yield* TestClock.adjust("3 minutes").pipe(runGenta);
      assert.deepStrictEqual(computer.heard, ["2009-01-01 06:45 baru.mp3"]);
    }),
  );

  it.effect("does not ring again after a restart within the minute", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      yield* Effect.gen(function* () {
        yield* publish(SCHOOL_DAYS);
        yield* TestClock.adjust("80 seconds");
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 rang"]);
      }).pipe(runGenta);
      yield* Effect.gen(function* () {
        yield* TestClock.adjust("2 minutes");
        assert.deepStrictEqual(computer.heard, [`${MONDAY} 06:45 built-in`]);
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 rang"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("records an interrupted bell when Genta quits during the sound", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      yield* Effect.gen(function* () {
        yield* publish(SCHOOL_DAYS);
        yield* TestClock.adjust("65 seconds");
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 ringing"]);
      }).pipe(runGenta);
      assert.deepStrictEqual(computer.cut, ["built-in"]);
      yield* Effect.gen(function* () {
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 interrupted"]);
        yield* TestClock.adjust("2 minutes");
        assert.deepStrictEqual(computer.heard, [`${MONDAY} 06:45 built-in`]);
      }).pipe(runGenta);
    }),
  );

  it.effect("does not ring again after a power cut during the sound", () =>
    Effect.gen(function* () {
      const { computer, database, runGenta, runGentaOn } = yield* makeComputer(
        JAKARTA,
        `${MONDAY} 06:44`,
      );
      const fs = yield* FileSystem.FileSystem;
      // The files as they are on the disk at the moment of the power cut.
      const left = `${database}.left`;
      yield* Effect.gen(function* () {
        yield* publish(SCHOOL_DAYS);
        yield* TestClock.adjust("65 seconds");
        yield* fs.copyFile(database, left);
        yield* fs.copyFile(`${database}-wal`, `${left}-wal`);
      }).pipe(runGenta);
      yield* Effect.gen(function* () {
        yield* TestClock.adjust("2 minutes");
        assert.deepStrictEqual(computer.heard, [`${MONDAY} 06:45 built-in`]);
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 interrupted"]);
      }).pipe(runGentaOn(left));
    }),
  );

  it.effect("records the bells of the days when the computer was off", () =>
    Effect.gen(function* () {
      const { computer, runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${MONDAY} 07:00`);
      yield* publish(SCHOOL_DAYS).pipe(runGenta);
      yield* setWallClock("2027-01-21 06:30");
      yield* Effect.gen(function* () {
        yield* TestClock.adjust("10 seconds");
        assert.deepStrictEqual(yield* rings(MONDAY), []);
        assert.deepStrictEqual(yield* rings(TUESDAY), ["06:45 missed"]);
        assert.deepStrictEqual(yield* rings("2027-01-20"), ["06:45 missed"]);
        assert.deepStrictEqual(yield* rings("2027-01-21"), []);
        assert.deepStrictEqual(yield* coming("2027-01-21"), ["06:45"]);
        assert.deepStrictEqual(computer.heard, []);
      }).pipe(runGenta);
    }),
  );

  it.effect("goes back 31 days at most", () =>
    Effect.gen(function* () {
      const { runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${MONDAY} 07:00`);
      yield* publish(SCHOOL_DAYS).pipe(runGenta);
      yield* setWallClock("2027-03-19 12:00");
      yield* Effect.gen(function* () {
        yield* TestClock.adjust("10 seconds");
        assert.deepStrictEqual(yield* rings("2027-02-16"), []);
        assert.deepStrictEqual(yield* rings("2027-02-17"), ["06:45 missed"]);
        assert.deepStrictEqual(yield* rings("2027-03-18"), ["06:45 missed"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("rings a bell at its new time when a publish moves it before it rings", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      yield* Effect.gen(function* () {
        yield* publish(SCHOOL_DAYS);
        yield* TestClock.adjust("30 seconds");
        yield* publish({ monday: [bell("06:47")] });
        assert.deepStrictEqual(yield* coming(MONDAY), ["06:47"]);
        yield* TestClock.adjust("5 minutes");
        assert.deepStrictEqual(computer.heard, [`${MONDAY} 06:47 built-in`]);
      }).pipe(runGenta);
    }),
  );

  it.effect("rings a bell at its new time when a publish moves it after it rang", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      yield* Effect.gen(function* () {
        yield* publish(SCHOOL_DAYS);
        yield* TestClock.adjust("2 minutes");
        yield* publish({ monday: [bell("06:47")] });
        yield* TestClock.adjust("5 minutes");
        assert.deepStrictEqual(computer.heard, [
          `${MONDAY} 06:45 built-in`,
          `${MONDAY} 06:47 built-in`,
        ]);
      }).pipe(runGenta);
    }),
  );

  it.effect("does not ring again when a publish lands in the minute of the bell", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      yield* Effect.gen(function* () {
        yield* publish(SCHOOL_DAYS);
        yield* TestClock.adjust("80 seconds");
        yield* publish({ monday: [bell("06:45", "Baru", "baru.mp3")] });
        yield* TestClock.adjust("5 minutes");
        assert.deepStrictEqual(computer.heard, [`${MONDAY} 06:45 built-in`]);
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 rang"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("keeps the old week for a minute that began before the publish", () =>
    Effect.gen(function* () {
      const { computer, runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      yield* Effect.gen(function* () {
        yield* publish(SCHOOL_DAYS);
        yield* TestClock.adjust("10 seconds");
        // The timers stand still, so the loop has not looked at 06:45 when the publish lands.
        yield* setWallClock(`${MONDAY} 06:45:01`);
        yield* publish({ monday: [bell("06:47", "Baru", "baru.mp3")] });
        yield* TestClock.adjust("5 minutes");
        assert.deepStrictEqual(computer.heard, [
          `${MONDAY} 06:45 built-in`,
          `${MONDAY} 06:47 baru.mp3`,
        ]);
      }).pipe(runGenta);
    }),
  );

  it.effect("follows the published week while the plans are edited", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      yield* Effect.gen(function* () {
        yield* publish(SCHOOL_DAYS);
        yield* save({ monday: [bell("06:46", "Baru", "baru.mp3")] });
        yield* TestClock.adjust("5 minutes");
        assert.deepStrictEqual(computer.heard, [`${MONDAY} 06:45 built-in`]);
      }).pipe(runGenta);
    }),
  );

  it.effect("plays two bells of one minute in the order of the plan", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      yield* Effect.gen(function* () {
        yield* publish({
          monday: [bell("06:45", "Masuk", "z.mp3"), bell("06:45", "Pengumuman", "a.mp3")],
        });
        yield* TestClock.adjust("65 seconds");
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 ringing", "06:45 waiting"]);
        yield* TestClock.adjust("1 minute");
        assert.deepStrictEqual(computer.heard, [`${MONDAY} 06:45 z.mp3`, `${MONDAY} 06:45 a.mp3`]);
        assert.deepStrictEqual(computer.cut, []);
      }).pipe(runGenta);
    }),
  );

  it.effect("warms the player once for each minute with a bell", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:43`);
      yield* Effect.gen(function* () {
        yield* publish({ monday: [bell("06:45"), bell("06:46"), bell("06:50")] });
        yield* TestClock.adjust("10 minutes");
        assert.deepStrictEqual(computer.warmed, [
          `${MONDAY} 06:44`,
          `${MONDAY} 06:45`,
          `${MONDAY} 06:49`,
        ]);
      }).pipe(runGenta);
    }),
  );

  it.effect("follows the order of the new plan when a minute comes again", () =>
    Effect.gen(function* () {
      const { computer, runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${MONDAY} 06:40`);
      yield* Effect.gen(function* () {
        const old = bell("06:45", "Masuk", "masuk.mp3");
        yield* publish({ monday: [old, old] });
        yield* setWallClock(`${MONDAY} 06:50`);
        yield* TestClock.adjust("10 seconds");
        yield* setWallClock(`${MONDAY} 06:44`);
        yield* publish({ monday: [bell("06:45", "Doa", "doa.mp3"), old, old] });
        assert.deepStrictEqual(yield* rings(MONDAY), []);
        assert.deepStrictEqual(yield* coming(MONDAY), ["06:45", "06:45", "06:45"]);
        yield* TestClock.adjust("2 minutes");
        assert.deepStrictEqual(computer.heard, [
          `${MONDAY} 06:45 doa.mp3`,
          `${MONDAY} 06:45 masuk.mp3`,
          `${MONDAY} 06:45 masuk.mp3`,
        ]);
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 rang", "06:45 rang", "06:45 rang"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("cuts a long sound when the next bell is due", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      computer.soundLength = Duration.minutes(2);
      yield* Effect.gen(function* () {
        yield* publish({
          monday: [bell("06:45", "Masuk", "lagu.mp3"), bell("06:46", "Doa", "doa.mp3")],
        });
        yield* TestClock.adjust("5 minutes");
        assert.deepStrictEqual(computer.heard, [
          `${MONDAY} 06:45 lagu.mp3`,
          `${MONDAY} 06:46 doa.mp3`,
        ]);
        assert.deepStrictEqual(computer.cut, ["lagu.mp3"]);
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 interrupted", "06:46 rang"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("rings as soon as a speaker connects within the minute", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      computer.speaker = false;
      yield* Effect.gen(function* () {
        yield* publish(SCHOOL_DAYS);
        yield* TestClock.adjust("90 seconds");
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 waiting no-speaker"]);
        computer.speaker = true;
        yield* TestClock.adjust("20 seconds");
        assert.deepStrictEqual(computer.heard, [`${MONDAY} 06:45 built-in`]);
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 rang"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("keeps ringing later bells after a morning without a speaker", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      computer.speaker = false;
      yield* Effect.gen(function* () {
        yield* publish({ monday: [bell("06:45"), bell("06:45"), bell("06:50")] });
        yield* TestClock.adjust("3 minutes");
        assert.deepStrictEqual(yield* rings(MONDAY), [
          "06:45 missed no-speaker",
          "06:45 missed no-speaker",
        ]);
        computer.speaker = true;
        yield* TestClock.adjust("5 minutes");
        assert.deepStrictEqual(computer.heard, [`${MONDAY} 06:50 built-in`]);
      }).pipe(runGenta);
    }),
  );

  it.effect("rings the built-in bell when the sound file is damaged", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      computer.unplayable.add("rusak.mp3");
      yield* Effect.gen(function* () {
        yield* publish({ monday: [bell("06:45", "Masuk", "rusak.mp3")] });
        yield* TestClock.adjust("2 minutes");
        assert.deepStrictEqual(computer.heard, [`${MONDAY} 06:45 built-in`]);
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 rang sound-unplayable"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("closes the window of a damaged sound before it opens one for the built-in bell", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      computer.unplayable.add("rusak.mp3");
      yield* Effect.gen(function* () {
        yield* publish({ monday: [bell("06:45", "Masuk", "rusak.mp3")] });
        yield* TestClock.adjust("65 seconds");
        assert.deepStrictEqual(computer.asked, ["rusak.mp3", "built-in"]);
        assert.strictEqual(computer.openWindows, 1);
        assert.strictEqual(computer.mostOpenWindows, 1);
        yield* TestClock.adjust("10 seconds");
        assert.strictEqual(computer.openWindows, 0);
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 rang sound-unplayable"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("rings the other bell of a minute when one cannot play", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      computer.unplayable.add("rusak.mp3").add(null);
      yield* Effect.gen(function* () {
        yield* publish({
          monday: [bell("06:45", "Masuk", "rusak.mp3"), bell("06:45", "Doa", "doa.mp3")],
        });
        yield* TestClock.adjust("3 minutes");
        assert.deepStrictEqual(computer.heard, [`${MONDAY} 06:45 doa.mp3`]);
        assert.deepStrictEqual(yield* rings(MONDAY), [
          "06:45 missed sound-unplayable",
          "06:45 rang",
        ]);
      }).pipe(runGenta);
    }),
  );

  it.effect("does not try again when the player fails after the claim", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      computer.playerBreaks = true;
      yield* Effect.gen(function* () {
        yield* publish(SCHOOL_DAYS);
        yield* TestClock.adjust("3 minutes");
        assert.deepStrictEqual(computer.heard, [`${MONDAY} 06:45 built-in`]);
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 failed player-failed"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("does not ring a bell whose sound was ready too late", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      computer.preparation = Duration.seconds(61);
      yield* Effect.gen(function* () {
        yield* publish(SCHOOL_DAYS);
        yield* TestClock.adjust("5 minutes");
        assert.deepStrictEqual(computer.heard, []);
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 missed"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("lets a ring be claimed only once", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      computer.speaker = false;
      yield* Effect.gen(function* () {
        const record = yield* RingRecord;
        yield* publish(SCHOOL_DAYS);
        yield* TestClock.adjust("65 seconds");
        const { waiting } = yield* record.catchUp;
        const claims = yield* Effect.forEach([...waiting, ...waiting], (ring) =>
          record.claim(ring, null),
        );
        assert.deepStrictEqual(claims, [true, false]);
        computer.speaker = true;
        yield* TestClock.adjust("1 minute");
        assert.deepStrictEqual(computer.heard, []);
      }).pipe(runGenta);
    }),
  );

  it.effect("rings the next bell after the player hung on one", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      computer.preparation = Duration.infinity;
      yield* Effect.gen(function* () {
        yield* publish({ monday: [bell("06:45"), bell("06:47")] });
        yield* TestClock.adjust("2 minutes");
        computer.preparation = Duration.zero;
        yield* TestClock.adjust("2 minutes");
        assert.deepStrictEqual(computer.heard, [`${MONDAY} 06:47 built-in`]);
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 missed", "06:47 rang"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("shows a database error and rings the bells after it", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      yield* Effect.gen(function* () {
        const engine = yield* BellEngine;
        const sql = yield* SqlClient.SqlClient;
        yield* publish(SCHOOL_DAYS);
        yield* TestClock.adjust("10 seconds");
        assert.deepStrictEqual(yield* engine.health, { _tag: "Working" });

        yield* sql`ALTER TABLE engine RENAME TO lost`;
        const since = yield* Effect.andThen(TestClock.adjust("5 seconds"), DateTime.now);
        yield* TestClock.adjust("10 seconds");
        const health = yield* engine.health;
        assert(health._tag === "Failing");
        assert.deepStrictEqual(health.since, since);
        assert.isNotEmpty(health.why);

        yield* sql`ALTER TABLE lost RENAME TO engine`;
        yield* TestClock.adjust("1 minute");
        assert.deepStrictEqual(yield* engine.health, { _tag: "Working" });
        assert.deepStrictEqual(computer.heard, [`${MONDAY} 06:45 built-in`]);
      }).pipe(runGenta);
    }),
  );

  it.effect("rings within the minute when the claim could not be written at first", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      yield* Effect.gen(function* () {
        const engine = yield* BellEngine;
        const sql = yield* SqlClient.SqlClient;
        yield* publish(SCHOOL_DAYS);
        yield* sql`
          CREATE TRIGGER disk_full BEFORE UPDATE OF state ON ring
          BEGIN SELECT RAISE(FAIL, 'disk full'); END`;
        yield* TestClock.adjust("80 seconds");
        assert.strictEqual((yield* engine.health)._tag, "Failing");
        assert.deepStrictEqual(computer.heard, []);

        yield* sql`DROP TRIGGER disk_full`;
        yield* TestClock.adjust("30 seconds");
        assert.deepStrictEqual(yield* engine.health, { _tag: "Working" });
        assert.deepStrictEqual(computer.heard, [`${MONDAY} 06:45 built-in`]);
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 rang"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("closes a ring whose end could not be written", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* publish(SCHOOL_DAYS);
        yield* TestClock.adjust("65 seconds");
        yield* sql`
          CREATE TRIGGER disk_full BEFORE UPDATE OF state ON ring
          BEGIN SELECT RAISE(FAIL, 'disk full'); END`;
        yield* TestClock.adjust("10 seconds");
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 ringing"]);

        yield* sql`DROP TRIGGER disk_full`;
        yield* TestClock.adjust("10 seconds");
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 interrupted"]);
        assert.deepStrictEqual(computer.heard, [`${MONDAY} 06:45 built-in`]);
      }).pipe(runGenta);
    }),
  );

  it.effect("follows the new time zone when it changes while Genta runs", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      yield* Effect.gen(function* () {
        yield* publish({ monday: [bell("06:45"), bell("08:46")] });
        yield* TestClock.adjust("10 seconds");
        computer.zone = "Asia/Jayapura";
        yield* TestClock.adjust("5 minutes");
        assert.deepStrictEqual(computer.heard, [`${MONDAY} 08:46 built-in`]);
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 missed", "08:46 rang"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("keeps a missed bell when the clock is set back over it", () =>
    Effect.gen(function* () {
      const { computer, runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      computer.speaker = false;
      yield* Effect.gen(function* () {
        yield* publish({ monday: [bell("06:45")] });
        yield* TestClock.adjust("3 minutes");
        yield* publish({ monday: [bell("06:30")] });
        yield* setWallClock("2027-01-10 07:00");
        yield* TestClock.adjust("10 seconds");
        yield* setWallClock(`${TUESDAY} 07:00`);
        yield* TestClock.adjust("10 seconds");
        assert.include(yield* rings(MONDAY), "06:45 missed no-speaker");
      }).pipe(runGenta);
    }),
  );

  it.effect("keeps a waiting bell when the clock leaves for 2009 and comes back at once", () =>
    Effect.gen(function* () {
      const { computer, runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      computer.speaker = false;
      yield* Effect.gen(function* () {
        yield* publish(SCHOOL_DAYS);
        yield* TestClock.adjust("65 seconds");
        yield* setWallClock("2009-01-01 06:45");
        yield* TestClock.adjust("6 seconds");
        yield* setWallClock(`${MONDAY} 06:45`);
        yield* TestClock.adjust("2 minutes");
        assert.lengthOf(yield* rings(MONDAY), 1);
      }).pipe(runGenta);
    }),
  );

  it.effect("records a new bell in a minute that rang under a wrong date", () =>
    Effect.gen(function* () {
      const { runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${TUESDAY} 06:44`);
      const first = bell("06:45", "Masuk", "masuk.mp3");
      yield* Effect.gen(function* () {
        yield* publish({ tuesday: [first] });
        yield* TestClock.adjust("2 minutes");
        yield* setWallClock(`${MONDAY} 08:00`);
        yield* TestClock.adjust("10 seconds");
        yield* publish({ tuesday: [first, bell("06:45", "Baru", "baru.mp3")] });
        yield* setWallClock(`${TUESDAY} 06:44`);
        yield* TestClock.adjust("3 minutes");
        assert.deepStrictEqual(yield* rings(TUESDAY), ["06:45 rang", "06:45 missed"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("does not ring a bell that was taken out of the week", () =>
    Effect.gen(function* () {
      const { computer, runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${TUESDAY} 06:44`);
      const first = bell("06:45", "Masuk", "masuk.mp3");
      computer.unplayable.add("lama.mp3").add(null);
      yield* Effect.gen(function* () {
        yield* publish({ tuesday: [first, bell("06:45", "Lama", "lama.mp3")] });
        yield* TestClock.adjust("2 minutes");
        yield* setWallClock(`${MONDAY} 08:00`);
        yield* TestClock.adjust("10 seconds");
        yield* publish({ tuesday: [first] });
        computer.unplayable.clear();
        yield* setWallClock(`${TUESDAY} 06:44`);
        yield* TestClock.adjust("3 minutes");
        assert.deepStrictEqual(computer.heard, [`${TUESDAY} 06:45 masuk.mp3`]);
      }).pipe(runGenta);
    }),
  );

  it.effect("records the bells that passed while the clock was a year ahead", () =>
    Effect.gen(function* () {
      const { runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${MONDAY} 06:30`);
      yield* Effect.gen(function* () {
        yield* publish(SCHOOL_DAYS);
        yield* setWallClock("2028-01-18 06:30");
        yield* TestClock.adjust("1 minute");
        yield* setWallClock(`${MONDAY} 06:50`);
        yield* TestClock.adjust("10 seconds");
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 missed"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("records the bells that passed under a wrong year after a long holiday", () =>
    Effect.gen(function* () {
      const { runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${MONDAY} 07:00`);
      yield* publish(SCHOOL_DAYS).pipe(runGenta);
      yield* setWallClock("2027-03-15 06:30");
      yield* Effect.gen(function* () {
        yield* TestClock.adjust("10 seconds");
        yield* setWallClock("2028-03-15 06:30");
        yield* TestClock.adjust("1 minute");
        yield* setWallClock("2027-03-15 06:50");
        yield* TestClock.adjust("10 seconds");
        assert.deepStrictEqual(yield* rings("2027-03-15"), ["06:45 missed"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("records the days off after the clock was 33 days ahead for a moment", () =>
    Effect.gen(function* () {
      const { runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${MONDAY} 06:30`);
      yield* Effect.gen(function* () {
        yield* publish(SCHOOL_DAYS);
        yield* setWallClock("2027-02-20 06:30");
        yield* TestClock.adjust("10 seconds");
        yield* setWallClock(`${MONDAY} 07:00`);
        yield* TestClock.adjust("10 seconds");
      }).pipe(runGenta);
      yield* setWallClock("2027-01-21 07:00");
      yield* Effect.gen(function* () {
        yield* TestClock.adjust("10 seconds");
        assert.deepStrictEqual(yield* rings(TUESDAY), ["06:45 missed"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("records the days off when a clock that was far ahead gets a shorter correction", () =>
    Effect.gen(function* () {
      const { runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${MONDAY} 06:00`);
      yield* Effect.andThen(publish(SCHOOL_DAYS), TestClock.adjust("10 seconds")).pipe(runGenta);
      yield* setWallClock("2027-02-19 07:00");
      yield* Effect.gen(function* () {
        yield* TestClock.adjust("10 seconds");
        yield* setWallClock("2027-01-20 07:00");
        yield* TestClock.adjust("10 seconds");
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 missed"]);
        assert.deepStrictEqual(yield* rings(TUESDAY), ["06:45 missed"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("records a bell that passed while the clock was far ahead and corrected in steps", () =>
    Effect.gen(function* () {
      const { runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${MONDAY} 06:30`);
      yield* Effect.gen(function* () {
        yield* publish(SCHOOL_DAYS);
        yield* setWallClock("2027-02-28 06:30");
        yield* TestClock.adjust("1 minute");
        yield* setWallClock("2027-02-10 06:50");
        yield* TestClock.adjust("10 seconds");
        yield* setWallClock(`${MONDAY} 06:51`);
        yield* TestClock.adjust("10 seconds");
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 missed"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("adds nothing to a minute that is already recorded when the clock goes far back", () =>
    Effect.gen(function* () {
      const { runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${MONDAY} 07:00`);
      yield* publish(SCHOOL_DAYS).pipe(runGenta);
      // Six weeks off.
      yield* setWallClock("2027-03-01 07:00");
      yield* Effect.gen(function* () {
        yield* publish({ monday: [bell("06:45", "Baru", "baru.mp3")] });
        yield* setWallClock("2027-03-10 07:00");
        yield* TestClock.adjust("10 seconds");
        yield* setWallClock("2027-02-05 07:00");
        yield* TestClock.adjust("10 seconds");
        assert.deepStrictEqual(yield* rings("2027-02-01"), ["06:45 missed"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("adds nothing to past days when the clock is set back a little after a holiday", () =>
    Effect.gen(function* () {
      const { runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${MONDAY} 07:00`);
      yield* publish(SCHOOL_DAYS).pipe(runGenta);
      yield* setWallClock("2027-03-15 07:00");
      yield* Effect.gen(function* () {
        yield* publish({ monday: [bell("06:30")] });
        yield* setWallClock("2027-03-15 06:50");
        yield* TestClock.adjust("10 seconds");
        assert.deepStrictEqual(yield* rings("2027-03-08"), ["06:45 missed"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("shows that the end of a bell could not be written after the next bell cut it", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      computer.soundLength = Duration.minutes(2);
      yield* Effect.gen(function* () {
        const engine = yield* BellEngine;
        const sql = yield* SqlClient.SqlClient;
        yield* publish({ monday: [bell("06:45"), bell("06:46")] });
        yield* sql`
          CREATE TRIGGER disk_full BEFORE UPDATE OF state ON ring WHEN NEW.state = 'interrupted'
          BEGIN SELECT RAISE(FAIL, 'disk full'); END`;
        yield* TestClock.adjust("115 seconds");
        assert.deepStrictEqual(yield* engine.health, { _tag: "Working" });
        yield* TestClock.adjust("6 seconds");
        assert.lengthOf(computer.heard, 2);
        assert.strictEqual((yield* engine.health)._tag, "Failing");
      }).pipe(runGenta);
    }),
  );

  it.effect("shows a bell that could not be written beside the failure of the look itself", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      computer.soundLength = Duration.seconds(12);
      yield* Effect.gen(function* () {
        const engine = yield* BellEngine;
        const sql = yield* SqlClient.SqlClient;
        yield* publish(SCHOOL_DAYS);
        yield* TestClock.adjust("61 seconds");
        // The sound ends at 06:45:12, and the look at 06:45:15 fails for its own reason too.
        yield* sql`
          CREATE TRIGGER disk_full BEFORE UPDATE OF state ON ring
          BEGIN SELECT RAISE(FAIL, 'disk full'); END`;
        yield* TestClock.adjust("14 seconds");
        const health = yield* engine.health;
        assert(health._tag === "Failing");
        assert.lengthOf(health.why.split("\n"), 2);
      }).pipe(runGenta);
    }),
  );

  it.effect("starts no bell while an older one still plays", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      computer.soundLength = Duration.minutes(5);
      computer.stopping = Duration.seconds(90);
      yield* Effect.gen(function* () {
        yield* publish({ monday: [bell("06:45"), bell("06:46"), bell("06:47")] });
        yield* TestClock.adjust("125 seconds");
        // Only the first sound is slow to stop.
        computer.stopping = Duration.zero;
        yield* TestClock.adjust("75 seconds");
        assert.deepStrictEqual(computer.heard, [`${MONDAY} 06:45 built-in`]);
        assert.deepStrictEqual(yield* rings(MONDAY), [
          "06:45 ringing",
          "06:46 missed",
          "06:47 waiting",
        ]);
        yield* TestClock.adjust("15 seconds");
        assert.deepStrictEqual(computer.cut, ["built-in"]);
        assert.deepStrictEqual(computer.heard, [
          `${MONDAY} 06:45 built-in`,
          `${MONDAY} 06:47 built-in`,
        ]);
        assert.deepStrictEqual(yield* rings(MONDAY), [
          "06:45 interrupted",
          "06:46 missed",
          "06:47 ringing",
        ]);
      }).pipe(runGenta);
    }),
  );

  it.effect("asks for the built-in bell only once in each attempt", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      computer.unplayable.add(null);
      yield* Effect.gen(function* () {
        yield* publish(SCHOOL_DAYS);
        yield* TestClock.adjust("61 seconds");
        assert.deepStrictEqual(computer.asked, ["built-in"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("logs a crash while the player warms up, and still rings", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      computer.warmBreaks = true;
      const logged = new Array<unknown>();
      yield* Effect.gen(function* () {
        yield* publish(SCHOOL_DAYS);
        yield* TestClock.adjust("2 minutes");
        assert.include(logged.map(String).join(), "The window crashed");
        assert.deepStrictEqual(computer.heard, [`${MONDAY} 06:45 built-in`]);
      }).pipe(
        runGenta,
        Effect.provide(Logger.layer([Logger.make(({ message }) => logged.push(message))])),
      );
    }),
  );

  it.effect("forgets the old problem when the minute of a bell comes again", () =>
    Effect.gen(function* () {
      const { computer, runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      computer.speaker = false;
      yield* Effect.gen(function* () {
        yield* publish(SCHOOL_DAYS);
        yield* TestClock.adjust("3 minutes");
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 missed no-speaker"]);
        yield* setWallClock(`${MONDAY} 06:44`);
        computer.preparation = Duration.infinity;
        yield* TestClock.adjust("65 seconds");
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 waiting"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("keeps the problem of a missed bell when the clock is wrong for a moment", () =>
    Effect.gen(function* () {
      const { computer, runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      computer.speaker = false;
      yield* Effect.gen(function* () {
        yield* publish(SCHOOL_DAYS);
        yield* TestClock.adjust("3 minutes");
        yield* setWallClock("2027-01-11 07:00");
        yield* TestClock.adjust("10 seconds");
        yield* setWallClock(`${MONDAY} 07:00`);
        yield* TestClock.adjust("10 seconds");
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 missed no-speaker"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("plays every bell at the volume that is set when it rings", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      yield* Effect.gen(function* () {
        yield* publish({ monday: [bell("06:45"), bell("06:47"), bell("06:49")] });
        yield* TestClock.adjust("2 minutes");
        yield* (yield* RingRecord).setVolume(Volume.make(35));
        yield* TestClock.adjust("2 minutes");
      }).pipe(runGenta);
      yield* TestClock.adjust("2 minutes").pipe(runGenta);
      assert.deepStrictEqual(computer.volumes, [100, 35, 35]);
    }),
  );

  it.effect("records a bell that comes due at volume 0 as muted, and rings the next one", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      yield* Effect.gen(function* () {
        yield* publish({ monday: [bell("06:45"), bell("06:47")] });
        yield* setVolume(0);
        yield* TestClock.adjust("80 seconds");
        assert.deepStrictEqual(computer.heard, []);
        assert.deepStrictEqual(computer.asked, []);
        assert.deepStrictEqual(computer.warmed, []);
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 muted"]);
        yield* setVolume(35);
        yield* TestClock.adjust("2 minutes");
        assert.deepStrictEqual(computer.heard, [`${MONDAY} 06:47 built-in`]);
        assert.deepStrictEqual(computer.warmed, [`${MONDAY} 06:46`]);
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 muted", "06:47 rang"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("keeps volume 0 across a restart, and a bell of that minute stays muted", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      yield* Effect.andThen(publish(SCHOOL_DAYS), setVolume(0)).pipe(runGenta);
      yield* TestClock.adjust("65 seconds").pipe(runGenta);
      yield* Effect.gen(function* () {
        yield* setVolume(100);
        yield* TestClock.adjust("2 minutes");
        assert.deepStrictEqual(computer.heard, []);
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 muted"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("never rings a bell that volume 0 muted when its minute comes again", () =>
    Effect.gen(function* () {
      const { computer, runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      yield* Effect.gen(function* () {
        yield* publish(SCHOOL_DAYS);
        yield* setVolume(0);
        yield* TestClock.adjust("2 minutes");
        yield* setVolume(100);
        yield* setWallClock(`${MONDAY} 06:44`);
        yield* TestClock.adjust("3 minutes");
        assert.deepStrictEqual(computer.heard, []);
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 muted"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("mutes a bell when the volume goes to 0 while the player gets ready", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      computer.preparation = Duration.seconds(10);
      yield* Effect.gen(function* () {
        yield* publish(SCHOOL_DAYS);
        yield* TestClock.adjust("65 seconds");
        yield* setVolume(0);
        yield* TestClock.adjust("10 seconds");
        assert.deepStrictEqual(computer.asked, ["built-in"]);
        assert.deepStrictEqual(computer.heard, []);
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 muted"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("mutes a bell that waits for a speaker when the volume goes to 0", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      computer.speaker = false;
      yield* Effect.gen(function* () {
        yield* publish(SCHOOL_DAYS);
        yield* TestClock.adjust("65 seconds");
        yield* setVolume(0);
        yield* TestClock.adjust("5 seconds");
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 muted"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("records a bell as missed when the computer was off at volume 0", () =>
    Effect.gen(function* () {
      const { runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${MONDAY} 06:40`);
      yield* Effect.andThen(publish(SCHOOL_DAYS), setVolume(0)).pipe(runGenta);
      yield* setWallClock(`${MONDAY} 07:00`);
      yield* Effect.gen(function* () {
        yield* TestClock.adjust("10 seconds");
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 missed"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("plays a bell to its end when the volume goes to 0 during the sound", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      yield* Effect.gen(function* () {
        yield* publish({ monday: [bell("06:45"), bell("06:45", "Doa", "doa.mp3")] });
        yield* TestClock.adjust("65 seconds");
        yield* setVolume(0);
        yield* TestClock.adjust("30 seconds");
        assert.deepStrictEqual(computer.heard, [`${MONDAY} 06:45 built-in`]);
        assert.deepStrictEqual(computer.cut, []);
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 rang", "06:45 muted"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("does not ring by hand at volume 0", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      yield* Effect.gen(function* () {
        const engine = yield* BellEngine;
        yield* setVolume(0);
        yield* engine.ringNow;
        assert.isFalse(yield* engine.sounding);
        assert.deepStrictEqual(computer.asked, []);
        yield* setVolume(35);
        yield* engine.ringNow;
        assert.deepStrictEqual(computer.volumes, [35]);
      }).pipe(runGenta);
    }),
  );

  it.effect("records a bell of a muted day as muted, without a sound", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      yield* Effect.gen(function* () {
        yield* publish(SCHOOL_DAYS);
        yield* mute(true);
        assert.deepStrictEqual(yield* rings(MONDAY), []);
        yield* TestClock.adjust("3 minutes");
        assert.deepStrictEqual(computer.asked, []);
        assert.deepStrictEqual(computer.warmed, []);
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 muted"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("rings the later bells of a day after it is unmuted", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      yield* Effect.gen(function* () {
        yield* publish({ monday: [bell("06:45"), bell("06:47")] });
        yield* mute(true);
        yield* TestClock.adjust("80 seconds");
        yield* mute(false);
        yield* TestClock.adjust("3 minutes");
        assert.deepStrictEqual(computer.heard, [`${MONDAY} 06:47 built-in`]);
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 muted", "06:47 rang"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("keeps the mute across a restart and ends it at midnight", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 23:57`);
      yield* Effect.andThen(
        publish({ monday: [bell("23:59")], tuesday: [bell("00:00"), bell("00:01")] }),
        mute(true),
      ).pipe(runGenta);
      yield* Effect.gen(function* () {
        yield* TestClock.adjust("5 minutes");
        assert.deepStrictEqual(yield* rings(MONDAY), ["23:59 muted"]);
        assert.deepStrictEqual(computer.warmed, [`${MONDAY} 23:59`, `${TUESDAY} 00:00`]);
        assert.deepStrictEqual(computer.heard, [
          `${TUESDAY} 00:00 built-in`,
          `${TUESDAY} 00:01 built-in`,
        ]);
      }).pipe(runGenta);
    }),
  );

  it.effect("never rings a muted bell when its minute comes again", () =>
    Effect.gen(function* () {
      const { computer, runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      yield* Effect.gen(function* () {
        yield* publish(SCHOOL_DAYS);
        yield* mute(true);
        yield* TestClock.adjust("2 minutes");
        yield* mute(false);
        yield* setWallClock(`${MONDAY} 06:44`);
        yield* TestClock.adjust("3 minutes");
        assert.deepStrictEqual(computer.heard, []);
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 muted"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("keeps the day muted when the clock is wrong for a while", () =>
    Effect.gen(function* () {
      const { computer, runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${MONDAY} 06:40`);
      yield* Effect.gen(function* () {
        yield* publish({ monday: [bell("06:45")], tuesday: [bell("06:41")] });
        yield* mute(true);
        yield* setWallClock(`${TUESDAY} 06:40`);
        yield* TestClock.adjust("90 seconds");
        yield* setWallClock(`${MONDAY} 06:44`);
        yield* TestClock.adjust("3 minutes");
        assert.deepStrictEqual(computer.heard, [`${TUESDAY} 06:41 built-in`]);
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 muted"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("does not mute a day that is still to come after a mute under a wrong date", () =>
    Effect.gen(function* () {
      const { computer, runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${TUESDAY} 06:00`);
      yield* Effect.gen(function* () {
        yield* publish({ monday: [bell("06:45")], tuesday: [bell("06:45")] });
        yield* mute(true);
        yield* setWallClock(`${MONDAY} 06:44`);
        yield* TestClock.adjust("2 minutes");
        yield* setWallClock(`${TUESDAY} 06:44`);
        yield* TestClock.adjust("2 minutes");
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 rang"]);
        assert.deepStrictEqual(yield* rings(TUESDAY), ["06:45 rang"]);
        assert.lengthOf(computer.heard, 2);
      }).pipe(runGenta);
    }),
  );

  it.effect("drops a mute for tomorrow in time for the first bell after midnight", () =>
    Effect.gen(function* () {
      const { computer, runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${TUESDAY} 06:00`);
      yield* Effect.andThen(publish({ tuesday: [bell("00:00")] }), mute(true)).pipe(runGenta);
      yield* setWallClock(`${MONDAY} 23:59`);
      yield* Effect.gen(function* () {
        yield* TestClock.adjust("80 seconds");
        assert.deepStrictEqual(computer.warmed, [`${MONDAY} 23:59`]);
        assert.deepStrictEqual(yield* rings(TUESDAY), ["00:00 rang"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("rings the rest of a muted day after the clock was a day behind", () =>
    Effect.gen(function* () {
      const { computer, runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${TUESDAY} 06:44`);
      yield* Effect.gen(function* () {
        yield* publish({ tuesday: [bell("06:45"), bell("06:47")] });
        yield* mute(true);
        yield* TestClock.adjust("80 seconds");
        yield* setWallClock(`${MONDAY} 06:46`);
        yield* TestClock.adjust("10 seconds");
        yield* setWallClock(`${TUESDAY} 06:44`);
        yield* TestClock.adjust("4 minutes");
        assert.deepStrictEqual(computer.heard, [`${TUESDAY} 06:47 built-in`]);
        assert.deepStrictEqual(yield* rings(TUESDAY), ["06:45 muted", "06:47 rang"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("mutes a bell that was missed when its minute comes again on a muted day", () =>
    Effect.gen(function* () {
      const { computer, runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      computer.speaker = false;
      yield* Effect.gen(function* () {
        yield* publish(SCHOOL_DAYS);
        yield* TestClock.adjust("3 minutes");
        yield* mute(true);
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 missed no-speaker"]);
        computer.speaker = true;
        yield* setWallClock(`${MONDAY} 06:44`);
        yield* TestClock.adjust("3 minutes");
        assert.deepStrictEqual(computer.heard, []);
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 muted"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("keeps a bell missed that was missed before the day was muted", () =>
    Effect.gen(function* () {
      const { computer, runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      computer.speaker = false;
      yield* Effect.gen(function* () {
        yield* publish(SCHOOL_DAYS);
        yield* TestClock.adjust("3 minutes");
        yield* mute(true);
        yield* setWallClock(`${MONDAY} 06:40`);
        yield* TestClock.adjust("10 seconds");
        yield* setWallClock(`${MONDAY} 07:00`);
        yield* TestClock.adjust("10 seconds");
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 missed no-speaker"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("mutes the bells of a week that is published on a muted day", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      yield* Effect.gen(function* () {
        yield* publish(SCHOOL_DAYS);
        yield* mute(true);
        yield* TestClock.adjust("70 seconds");
        yield* publish({ monday: [bell("06:47", "Baru", "baru.mp3")] });
        yield* TestClock.adjust("5 minutes");
        assert.deepStrictEqual(computer.heard, []);
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 muted", "06:47 muted"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("records the bells of a muted day when the computer was off for the rest of it", () =>
    Effect.gen(function* () {
      const { runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${MONDAY} 06:40`);
      yield* Effect.andThen(publish(SCHOOL_DAYS), mute(true)).pipe(runGenta);
      yield* setWallClock(`${TUESDAY} 07:00`);
      yield* Effect.gen(function* () {
        yield* mute(true);
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 muted"]);
        assert.deepStrictEqual(yield* rings(TUESDAY), ["06:45 missed"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("mutes a bell that still waits for a speaker", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      computer.speaker = false;
      yield* Effect.gen(function* () {
        yield* publish(SCHOOL_DAYS);
        yield* TestClock.adjust("65 seconds");
        yield* mute(true);
        computer.speaker = true;
        yield* TestClock.adjust("2 minutes");
        assert.deepStrictEqual(computer.heard, []);
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 muted"]);
      }).pipe(runGenta);
    }),
  );

  it.effect(
    "cuts the bell that rings when the day is muted, and mutes the next in its minute",
    () =>
      Effect.gen(function* () {
        const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
        yield* Effect.gen(function* () {
          yield* publish({ monday: [bell("06:45"), bell("06:45", "Doa", "doa.mp3")] });
          yield* TestClock.adjust("65 seconds");
          yield* mute(true);
          assert.deepStrictEqual(computer.cut, ["built-in"]);
          yield* TestClock.adjust("2 minutes");
          assert.deepStrictEqual(computer.heard, [`${MONDAY} 06:45 built-in`]);
          assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 interrupted", "06:45 muted"]);
        }).pipe(runGenta);
      }),
  );

  it.effect("rings by hand at the set volume, on a muted day, without a record", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      yield* Effect.gen(function* () {
        const engine = yield* BellEngine;
        yield* (yield* RingRecord).setVolume(Volume.make(35));
        yield* mute(true);
        yield* engine.ringNow;
        assert.isTrue(yield* engine.sounding);
        assert.deepStrictEqual(computer.heard, [`${MONDAY} 06:44 built-in`]);
        yield* TestClock.adjust("11 seconds");
        assert.isFalse(yield* engine.sounding);
        assert.deepStrictEqual(computer.volumes, [35]);
        assert.deepStrictEqual(computer.cut, []);
        assert.deepStrictEqual(yield* rings(MONDAY), []);
      }).pipe(runGenta);
    }),
  );

  it.effect("lets a due bell cut a bell that was rung by hand", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      computer.stopping = Duration.seconds(3);
      yield* Effect.gen(function* () {
        yield* publish({ monday: [bell("06:45", "Masuk", "masuk.mp3")] });
        yield* TestClock.adjust("55 seconds");
        yield* (yield* BellEngine).ringNow;
        yield* TestClock.adjust("7 seconds");
        assert.deepStrictEqual(computer.heard, [`${MONDAY} 06:44 built-in`]);
        yield* TestClock.adjust("20 seconds");
        assert.deepStrictEqual(computer.cut, ["built-in"]);
        assert.deepStrictEqual(computer.heard, [
          `${MONDAY} 06:44 built-in`,
          `${MONDAY} 06:45 masuk.mp3`,
        ]);
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 rang"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("does not ring by hand over a scheduled bell, and does again after it", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      yield* Effect.gen(function* () {
        const engine = yield* BellEngine;
        yield* publish({ monday: [bell("06:45", "Masuk", "masuk.mp3")] });
        yield* TestClock.adjust("65 seconds");
        yield* engine.ringNow;
        yield* TestClock.adjust("6 seconds");
        assert.deepStrictEqual(computer.heard, [`${MONDAY} 06:45 masuk.mp3`]);
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 rang"]);
        yield* engine.ringNow;
        assert.deepStrictEqual(computer.heard, [
          `${MONDAY} 06:45 masuk.mp3`,
          `${MONDAY} 06:45 built-in`,
        ]);
        yield* TestClock.adjust("20 seconds");
        assert.deepStrictEqual(computer.cut, []);
      }).pipe(runGenta);
    }),
  );

  it.effect("plays one sound when it is asked to ring twice", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      yield* Effect.gen(function* () {
        const engine = yield* BellEngine;
        yield* engine.ringNow;
        yield* engine.ringNow;
        yield* TestClock.adjust("30 seconds");
        assert.lengthOf(computer.heard, 1);
      }).pipe(runGenta);
    }),
  );

  it.effect("says why a bell cannot ring by hand", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      computer.speaker = false;
      yield* Effect.gen(function* () {
        const engine = yield* BellEngine;
        assert.strictEqual((yield* Effect.flip(engine.ringNow))._tag, "NoSpeaker");
        assert.isFalse(yield* engine.sounding);
        yield* TestClock.adjust("10 seconds");
        assert.deepStrictEqual(yield* engine.health, { _tag: "Working" });
      }).pipe(runGenta);
    }),
  );

  it.effect("stops a bell that was rung by hand", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      yield* Effect.gen(function* () {
        const engine = yield* BellEngine;
        yield* engine.stop;
        yield* engine.ringNow;
        yield* TestClock.adjust("2 seconds");
        yield* engine.stop;
        assert.isFalse(yield* engine.sounding);
        assert.deepStrictEqual(computer.cut, ["built-in"]);
        yield* engine.ringNow;
        assert.lengthOf(computer.heard, 2);
      }).pipe(runGenta);
    }),
  );

  it.effect("stops a scheduled bell, records it as interrupted, and rings the next one", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      yield* Effect.gen(function* () {
        const engine = yield* BellEngine;
        yield* publish({
          monday: [bell("06:45", "Masuk", "masuk.mp3"), bell("06:47", "Doa", "doa.mp3")],
        });
        yield* TestClock.adjust("65 seconds");
        assert.isTrue(yield* engine.sounding);
        yield* engine.stop;
        assert.isFalse(yield* engine.sounding);
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 interrupted"]);
        yield* TestClock.adjust("3 minutes");
        assert.deepStrictEqual(computer.cut, ["masuk.mp3"]);
        assert.deepStrictEqual(computer.heard, [
          `${MONDAY} 06:45 masuk.mp3`,
          `${MONDAY} 06:47 doa.mp3`,
        ]);
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 interrupted", "06:47 rang"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("rings the second bell of a minute after the first one was stopped", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      yield* Effect.gen(function* () {
        yield* publish({
          monday: [bell("06:45", "Masuk", "masuk.mp3"), bell("06:45", "Doa", "doa.mp3")],
        });
        yield* TestClock.adjust("62 seconds");
        yield* (yield* BellEngine).stop;
        yield* TestClock.adjust("20 seconds");
        assert.deepStrictEqual(computer.heard, [
          `${MONDAY} 06:45 masuk.mp3`,
          `${MONDAY} 06:45 doa.mp3`,
        ]);
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 interrupted", "06:45 rang"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("learns that the speaker is missing in the minute before a bell", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:43`);
      computer.speaker = false;
      yield* Effect.gen(function* () {
        const engine = yield* BellEngine;
        yield* publish(SCHOOL_DAYS);
        yield* TestClock.adjust("65 seconds");
        assert.deepStrictEqual(computer.warmed, [`${MONDAY} 06:44`]);
        assert.strictEqual(yield* engine.speaker, "absent");
      }).pipe(runGenta);
    }),
  );

  it.effect("looks for the speaker only while someone asks", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:00`);
      computer.preparation = Duration.seconds(1);
      const askFor = Effect.fnUntraced(function* (seconds: number) {
        const { speaker } = yield* BellEngine;
        yield* Effect.repeat(Effect.andThen(TestClock.adjust("1 second"), speaker), {
          times: seconds - 1,
        });
        return yield* speaker;
      });
      yield* Effect.gen(function* () {
        const { speaker } = yield* BellEngine;
        yield* TestClock.adjust("5 minutes");
        assert.lengthOf(computer.warmed, 0);

        assert.strictEqual(yield* speaker, "unknown");
        assert.strictEqual(yield* askFor(50), "present");
        assert.lengthOf(computer.warmed, 1);

        computer.speaker = false;
        assert.strictEqual(yield* askFor(20), "absent");
        assert.lengthOf(computer.warmed, 2);
        computer.speaker = true;
        assert.strictEqual(yield* askFor(15), "present");

        yield* TestClock.adjust("10 minutes");
        assert.lengthOf(computer.warmed, 3);
        assert.strictEqual(yield* speaker, "unknown");
      }).pipe(runGenta);
    }),
  );

  it.effect("tells what it knows about the speaker without a look at it", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:40`);
      computer.speaker = false;
      yield* Effect.gen(function* () {
        const { knownSpeaker } = yield* BellEngine;
        yield* publish(SCHOOL_DAYS);
        const askFor = (seconds: number) =>
          Effect.repeat(Effect.andThen(TestClock.adjust("1 second"), knownSpeaker), {
            times: seconds - 1,
          });
        assert.strictEqual(yield* askFor(200), "unknown");
        assert.lengthOf(computer.warmed, 0);

        yield* TestClock.adjust("41 seconds");
        assert.strictEqual(yield* knownSpeaker, "absent");
        assert.strictEqual(yield* askFor(200), "unknown");
        assert.deepStrictEqual(computer.warmed, [`${MONDAY} 06:44`]);
      }).pipe(runGenta);
    }),
  );

  it.effect("remembers the minute that the last run had reached", () =>
    Effect.gen(function* () {
      const { runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      const reached = Effect.map(RingRecord, ({ reachedBefore }) => reachedBefore);
      yield* Effect.gen(function* () {
        assert.isNull(yield* reached);
        yield* TestClock.adjust("2 minutes");
      }).pipe(runGenta);
      yield* setWallClock(`${MONDAY} 09:00`);
      yield* Effect.gen(function* () {
        yield* TestClock.adjust("2 minutes");
        assert.strictEqual(yield* reached, `${MONDAY} 06:46`);
      }).pipe(runGenta);
    }),
  );

  it.effect("learns about the speaker from a bell, and does not look while one plays", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:00`);
      computer.soundLength = Duration.minutes(3);
      yield* Effect.gen(function* () {
        const engine = yield* BellEngine;
        yield* engine.ringNow;
        assert.strictEqual(yield* engine.speaker, "present");
        yield* TestClock.adjust("90 seconds");
        yield* engine.speaker;
        yield* TestClock.adjust("1 second");
        assert.lengthOf(computer.warmed, 0);
        yield* TestClock.adjust("2 minutes");
        assert.strictEqual(yield* engine.speaker, "present");
      }).pipe(runGenta);
    }),
  );

  it.effect("knows the speaker during a long sound, and for two minutes after it is cut", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:00`);
      computer.soundLength = Duration.minutes(10);
      // A look that takes time cannot refresh the answer that starts it.
      computer.preparation = Duration.seconds(1);
      yield* Effect.gen(function* () {
        const engine = yield* BellEngine;
        yield* Effect.forkChild(engine.ringNow);
        yield* TestClock.adjust("5 minutes");
        assert.isTrue(yield* engine.sounding);
        assert.strictEqual(yield* engine.speaker, "present");
        yield* engine.stop;
        yield* TestClock.adjust("50 seconds");
        assert.strictEqual(yield* engine.speaker, "present");
        assert.lengthOf(computer.warmed, 0);
        yield* TestClock.adjust("2 minutes");
        assert.strictEqual(yield* engine.speaker, "unknown");
      }).pipe(runGenta);
    }),
  );

  it.effect("does not trust the speaker after a bell that failed", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      computer.playerBreaks = true;
      yield* Effect.gen(function* () {
        const engine = yield* BellEngine;
        yield* publish(SCHOOL_DAYS);
        yield* TestClock.adjust("61 seconds");
        assert.deepStrictEqual(yield* rings(MONDAY), ["06:45 failed player-failed"]);
        assert.strictEqual(yield* engine.speaker, "unknown");
        computer.speaker = false;
        yield* TestClock.adjust("10 seconds");
        yield* engine.speaker;
        yield* TestClock.adjust("1 second");
        assert.strictEqual(yield* engine.speaker, "absent");
      }).pipe(runGenta);
    }),
  );
});
