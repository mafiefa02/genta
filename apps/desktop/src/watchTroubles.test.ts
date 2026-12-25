import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Function from "effect/Function";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { BellEngine } from "./bells/bellEngine.ts";
import { RingRecord } from "./bells/ringRecord.ts";
import { Volume } from "./bells/soundPlayer.ts";
import { bell, JAKARTA, makeComputer, MONDAY, publish, TUESDAY } from "./computer.testkit.ts";
import { type Complaint, tooltipOf, type TrayState } from "./screen/problems.ts";
import { watchTroubles } from "./watchTroubles.ts";

const read = ({ title, detail }: Complaint) => `${title} | ${detail}`;

const AT_RISK =
  "Pengeras suara tidak ditemukan | Bel 06.45 tidak akan berbunyi. Sambungkan pengeras suara ke komputer ini.";
const MISSED = "Bel 06.45 terlewat. | Pengeras suara tidak ditemukan saat itu.";
const NOT_READY = "Komputer atau Genta tidak siap saat itu.";

/** A computer whose user reads the notifications and the tray, over several runs of Genta. */
const makeWatched = Effect.fnUntraced(function* (wallClock: string) {
  const made = yield* makeComputer(JAKARTA, wallClock);
  const seen = {
    warnings: new Array<string>(),
    /** The notifications that nobody took away. */
    kept: new Set<string>(),
    tray: null as string | null,
    icon: "working" as TrayState["icon"],
    tooltip: "Genta",
  };
  const watch = watchTroubles({
    warn: (warning) => {
      const text = read(warning);
      seen.warnings.push(text);
      seen.kept.add(text);
      return () => seen.kept.delete(text);
    },
    show: (state) => {
      seen.tray = state.icon === "wrong" ? read(state.trouble) : null;
      seen.icon = state.icon;
      seen.tooltip = tooltipOf(state);
    },
  });
  const watched = <A, E, R>(use: Effect.Effect<A, E, R>) =>
    Effect.scoped(Effect.andThen(Effect.forkScoped(watch), use));
  const runWatched = Function.flow(watched, made.runGentaOn(":memory:"));
  /** Keeps the record for the next run. */
  const runWatchedOnDisk = Function.flow(watched, made.runGenta);
  return { ...made, seen, runWatched, runWatchedOnDisk };
});

const ONE_BELL = { monday: [bell("06:45")] };

layer(NodeServices.layer)("watchTroubles", (it) => {
  it.effect("warns before and after a bell without a speaker, once each", () =>
    Effect.gen(function* () {
      const { computer, seen, runWatched } = yield* makeWatched(`${MONDAY} 06:43`);
      computer.speaker = false;
      yield* Effect.gen(function* () {
        yield* publish(ONE_BELL);
        yield* TestClock.adjust("59 seconds");
        assert.deepStrictEqual(seen.warnings, []);
        assert.isNull(seen.tray);

        yield* TestClock.adjust("10 seconds");
        assert.deepStrictEqual(seen.warnings, [AT_RISK]);
        assert.strictEqual(seen.tray, AT_RISK);
        yield* TestClock.adjust("1 minute");
        assert.strictEqual(
          seen.tray,
          "Pengeras suara tidak ditemukan | Bel 06.45 belum berbunyi. Sambungkan pengeras suara ke komputer ini.",
        );

        yield* TestClock.adjust("1 minute");
        assert.deepStrictEqual(seen.warnings, [AT_RISK, MISSED]);
        assert.deepStrictEqual([...seen.kept], [MISSED]);
        yield* TestClock.adjust("10 minutes");
        assert.lengthOf(seen.warnings, 2);
        assert.strictEqual(seen.tray, MISSED);
        // Only the windows of the bell itself told Genta about the speaker.
        assert.deepStrictEqual(computer.warmed, [`${MONDAY} 06:44`]);
      }).pipe(runWatched);
    }),
  );

  it.effect("takes the warning back when the speaker is connected in time", () =>
    Effect.gen(function* () {
      const { computer, seen, runWatched } = yield* makeWatched(`${MONDAY} 06:44`);
      computer.speaker = false;
      yield* Effect.gen(function* () {
        yield* publish(ONE_BELL);
        yield* TestClock.adjust("30 seconds");
        assert.deepStrictEqual([...seen.kept], [AT_RISK]);
        computer.speaker = true;
        yield* TestClock.adjust("40 seconds");
        assert.lengthOf(computer.heard, 1);
        assert.deepStrictEqual(seen.warnings, [AT_RISK]);
        assert.deepStrictEqual([...seen.kept], []);
        assert.isNull(seen.tray);
      }).pipe(runWatched);
    }),
  );

  it.effect("warns once ahead of a bell when the speaker comes and goes", () =>
    Effect.gen(function* () {
      const { computer, seen, runWatched } = yield* makeWatched(`${MONDAY} 06:44`);
      computer.speaker = false;
      yield* Effect.gen(function* () {
        yield* publish(ONE_BELL);
        yield* TestClock.adjust("15 seconds");
        computer.speaker = true;
        yield* (yield* BellEngine).speaker;
        yield* TestClock.adjust("10 seconds");
        assert.deepStrictEqual([...seen.kept], []);
        computer.speaker = false;
        yield* TestClock.adjust("40 seconds");
        assert.include(seen.tray ?? "", "Bel 06.45 belum berbunyi.");
        assert.deepStrictEqual(seen.warnings, [AT_RISK]);
      }).pipe(runWatched);
    }),
  );

  it.effect("clears the tray when a later bell rings, and keeps the notification", () =>
    Effect.gen(function* () {
      const { computer, seen, runWatched, setWallClock } = yield* makeWatched(`${MONDAY} 06:44`);
      computer.speaker = false;
      yield* Effect.gen(function* () {
        yield* publish({ monday: [bell("06:45"), bell("08:00"), bell("09:00")] });
        yield* TestClock.adjust("4 minutes");
        assert.strictEqual(seen.tray, MISSED);
        computer.speaker = true;
        yield* setWallClock(`${MONDAY} 07:59`);
        yield* TestClock.adjust("2 minutes");
        assert.isNull(seen.tray);
        assert.deepStrictEqual([...seen.kept], [MISSED]);

        // The tray counts the losses of today, as the screen does. A notification is about one loss.
        computer.playerBreaks = true;
        yield* setWallClock(`${MONDAY} 08:59`);
        yield* TestClock.adjust("2 minutes");
        const detail = "Pemutar suara bermasalah saat itu. Bel berikutnya tetap akan dicoba.";
        assert.strictEqual(seen.warnings.at(-1), `Bel 09.00 gagal berbunyi. | ${detail}`);
        assert.strictEqual(
          seen.tray,
          `2 bel tidak berbunyi semestinya, terakhir 09.00. | ${detail}`,
        );
        yield* setWallClock(`${TUESDAY} 00:02`);
        yield* TestClock.adjust("10 seconds");
        assert.isNull(seen.tray);
        assert.lengthOf(seen.warnings, 3);
      }).pipe(runWatched);
    }),
  );

  it.effect("warns about the last bell of a day after midnight", () =>
    Effect.gen(function* () {
      const { computer, seen, runWatched } = yield* makeWatched(`${MONDAY} 23:58`);
      computer.speaker = false;
      yield* Effect.gen(function* () {
        yield* publish({ monday: [bell("23:59")], tuesday: [bell("00:00")] });
        yield* TestClock.adjust("5 minutes");
        assert.deepStrictEqual(seen.warnings, [
          AT_RISK.replace("06.45", "23.59"),
          MISSED.replace("06.45", "23.59"),
          "Pengeras suara tidak ditemukan | Bel 00.00 belum berbunyi. Sambungkan pengeras suara ke komputer ini.",
          MISSED.replace("06.45", "00.00"),
        ]);
      }).pipe(runWatched);
    }),
  );

  it.effect("says nothing about a bell that the user silenced", () =>
    Effect.gen(function* () {
      const { computer, seen, runWatched, setWallClock } = yield* makeWatched(`${MONDAY} 06:43`);
      computer.speaker = false;
      yield* Effect.gen(function* () {
        yield* publish({ monday: [bell("06:45")], tuesday: [bell("06:45")] });
        yield* (yield* BellEngine).setMuted(true);
        yield* TestClock.adjust("4 minutes");
        yield* (yield* BellEngine).setMuted(false);
        yield* (yield* RingRecord).setVolume(Volume.make(0));
        yield* setWallClock(`${TUESDAY} 06:44`);
        // An open window looks for the speaker also at volume 0.
        yield* (yield* BellEngine).speaker;
        yield* TestClock.adjust("10 seconds");
        assert.include(seen.tray ?? "", "Pengeras suara tidak ditemukan");
        yield* TestClock.adjust("4 minutes");
        const { rings } = yield* (yield* RingRecord).overview.pipe(
          Effect.map(({ today }) => today),
        );
        assert.deepStrictEqual(
          rings.map(({ minute, status }) => `${minute} ${status}`),
          [`${TUESDAY} 06:45 muted`],
        );
        assert.deepStrictEqual(seen.warnings, []);
        assert.isNull(seen.tray);
      }).pipe(runWatched);
    }),
  );

  it.effect("shows a muted day until midnight, without a warning or a look for the speaker", () =>
    Effect.gen(function* () {
      const { computer, seen, runWatched, setWallClock } = yield* makeWatched(`${MONDAY} 06:43`);
      yield* Effect.gen(function* () {
        yield* publish({ monday: [bell("06:45")], tuesday: [bell("06:45")] });
        yield* TestClock.adjust("10 seconds");
        assert.strictEqual(seen.icon, "working");
        yield* (yield* BellEngine).setMuted(true);
        yield* TestClock.adjust("10 minutes");
        assert.strictEqual(seen.icon, "silent");
        assert.strictEqual(seen.tooltip, "Genta\nDisenyapkan hari ini");

        yield* setWallClock(`${MONDAY} 23:59`);
        yield* TestClock.adjust("50 seconds");
        assert.strictEqual(seen.icon, "silent");
        yield* TestClock.adjust("15 seconds");
        assert.strictEqual(seen.icon, "working");
        assert.strictEqual(seen.tooltip, "Genta");
        assert.deepStrictEqual(seen.warnings, []);
        assert.deepStrictEqual(computer.warmed, []);
        assert.strictEqual(computer.mostOpenWindows, 0);
      }).pipe(runWatched);
    }),
  );

  it.effect("shows volume 0 until it is raised, and a failing Genta above it", () =>
    Effect.gen(function* () {
      const { seen, runWatched } = yield* makeWatched(`${MONDAY} 06:00`);
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const record = yield* RingRecord;
        yield* publish(ONE_BELL);
        yield* record.setVolume(Volume.make(0));
        yield* TestClock.adjust("10 seconds");
        assert.strictEqual(seen.icon, "silent");
        assert.strictEqual(seen.tooltip, "Genta\nVolume 0, bel senyap");
        yield* (yield* BellEngine).setMuted(true);
        yield* TestClock.adjust("10 seconds");
        // The screen names the volume first too.
        assert.strictEqual(seen.tooltip, "Genta\nVolume 0, bel senyap");
        assert.deepStrictEqual(seen.warnings, []);

        yield* sql`
          CREATE TRIGGER disk_full BEFORE UPDATE ON engine
          BEGIN SELECT RAISE(FAIL, 'disk full'); END`;
        yield* TestClock.adjust("70 seconds");
        assert.strictEqual(seen.icon, "wrong");
        assert.include(seen.tooltip, "Genta bermasalah");
        yield* sql`DROP TRIGGER disk_full`;
        yield* TestClock.adjust("10 seconds");
        assert.strictEqual(seen.icon, "silent");

        yield* (yield* BellEngine).setMuted(false);
        yield* record.setVolume(Volume.make(60));
        yield* TestClock.adjust("10 seconds");
        assert.strictEqual(seen.icon, "working");
        assert.strictEqual(seen.tooltip, "Genta");
      }).pipe(runWatched);
    }),
  );

  it.effect("keeps showing a lost bell on a day that the user then mutes", () =>
    Effect.gen(function* () {
      const { computer, seen, runWatched } = yield* makeWatched(`${MONDAY} 06:44`);
      computer.speaker = false;
      yield* Effect.gen(function* () {
        yield* publish(ONE_BELL);
        yield* TestClock.adjust("3 minutes");
        yield* (yield* BellEngine).setMuted(true);
        yield* TestClock.adjust("10 seconds");
        assert.strictEqual(seen.icon, "wrong");
        assert.strictEqual(seen.tray, MISSED);
      }).pipe(runWatched);
    }),
  );

  it.effect("waits before it warns that Genta itself fails, and warns once", () =>
    Effect.gen(function* () {
      const { seen, runWatched } = yield* makeWatched(`${MONDAY} 06:00`);
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* publish(ONE_BELL);
        // The record can still be read, and the engine cannot write to it.
        const fail = sql`
          CREATE TRIGGER disk_full BEFORE UPDATE ON engine
          BEGIN SELECT RAISE(FAIL, 'disk full'); END`;
        const works = sql`DROP TRIGGER disk_full`;

        yield* fail;
        yield* TestClock.adjust("70 seconds");
        assert.include(seen.tray ?? "", "Genta bermasalah");
        yield* works;
        yield* TestClock.adjust("10 seconds");
        assert.isNull(seen.tray);
        assert.deepStrictEqual(seen.warnings, []);

        yield* fail;
        yield* TestClock.adjust("10 minutes");
        assert.lengthOf(seen.warnings, 1);
        assert.match(
          seen.warnings[0] ?? "",
          /^Genta bermasalah \| Bel mungkin tidak berbunyi sejak .+\. Jika berlanjut, mulai ulang komputer ini\.$/,
        );
        assert.strictEqual(seen.tray, seen.warnings[0]);
        yield* works;
        yield* TestClock.adjust("10 seconds");
        assert.isNull(seen.tray);
        assert.deepStrictEqual([...seen.kept], []);
      }).pipe(runWatched);
    }),
  );

  it.effect("warns when Genta cannot read its bells", () =>
    Effect.gen(function* () {
      const { seen, runWatched } = yield* makeWatched(`${MONDAY} 06:00`);
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* publish(ONE_BELL);
        yield* sql`ALTER TABLE engine RENAME TO lost`;
        yield* TestClock.adjust("2 minutes");
        const unreadable =
          "Jadwal tidak dapat dibaca | Bel mungkin tidak berbunyi. Jika berlanjut, mulai ulang komputer ini.";
        assert.deepStrictEqual(seen.warnings, [unreadable]);
        assert.strictEqual(seen.tray, unreadable);
        yield* sql`ALTER TABLE lost RENAME TO engine`;
        yield* TestClock.adjust("10 seconds");
        assert.isNull(seen.tray);
        assert.deepStrictEqual([...seen.kept], []);
      }).pipe(runWatched);
    }),
  );

  it.effect("does not repeat a warning after a restart, and the tray still knows", () =>
    Effect.gen(function* () {
      const { computer, seen, runWatchedOnDisk } = yield* makeWatched(`${MONDAY} 06:44`);
      yield* Effect.gen(function* () {
        yield* publish({ monday: [bell("06:45"), bell("06:47")] });
        computer.speaker = false;
        yield* TestClock.adjust("150 seconds");
        computer.speaker = true;
        computer.playerBreaks = true;
        yield* TestClock.adjust("40 seconds");
      }).pipe(runWatchedOnDisk);
      const failed =
        "Bel 06.47 gagal berbunyi. | Pemutar suara bermasalah saat itu. Bel berikutnya tetap akan dicoba.";
      assert.deepStrictEqual(seen.warnings.slice(-3), [
        MISSED,
        AT_RISK.replace("06.45", "06.47"),
        failed,
      ]);
      const before = seen.warnings.length;

      seen.tray = null;
      // In the minute of the bell that failed, and after it.
      yield* TestClock.adjust("20 seconds").pipe(runWatchedOnDisk);
      yield* TestClock.adjust("5 minutes").pipe(runWatchedOnDisk);
      assert.lengthOf(seen.warnings, before);
      assert.include(seen.tray ?? "", "2 bel tidak berbunyi semestinya, terakhir 06.47.");
    }),
  );

  it.effect("tells once about the bells of today that passed while the computer was off", () =>
    Effect.gen(function* () {
      const { seen, runWatchedOnDisk, setWallClock } = yield* makeWatched(`${MONDAY} 06:46`);
      const bells = [bell("06:45"), bell("08:00"), bell("09:00"), bell("16:00")];
      yield* Effect.gen(function* () {
        yield* publish({ monday: bells, tuesday: bells });
        yield* TestClock.adjust("1 minute");
      }).pipe(runWatchedOnDisk);
      const lost = `3 bel tidak berbunyi semestinya, terakhir 09.00. | ${NOT_READY}`;

      yield* setWallClock(`${TUESDAY} 09:30`);
      yield* TestClock.adjust("5 minutes").pipe(runWatchedOnDisk);
      assert.deepStrictEqual(seen.warnings, [lost]);
      assert.strictEqual(seen.tray, lost);
      yield* TestClock.adjust("5 minutes").pipe(runWatchedOnDisk);
      assert.lengthOf(seen.warnings, 1);
    }),
  );

  it.effect("tells once about the bells that a sleeping computer missed", () =>
    Effect.gen(function* () {
      const { seen, runWatched, setWallClock } = yield* makeWatched(`${MONDAY} 06:00`);
      yield* Effect.gen(function* () {
        yield* publish({ monday: [bell("06:45"), bell("08:00")] });
        yield* TestClock.adjust("1 minute");
        yield* setWallClock(`${MONDAY} 09:30`);
        yield* TestClock.adjust("5 minutes");
        assert.deepStrictEqual(seen.warnings, [
          `2 bel tidak berbunyi semestinya, terakhir 08.00. | ${NOT_READY}`,
        ]);
      }).pipe(runWatched);
    }),
  );
});
