import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, layer } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { LocalMinute } from "../bells/localTime.ts";
import { RingRecord } from "../bells/ringRecord.ts";
import { type Bell, everyDay, NO_DATES } from "../bells/schedule.ts";
import { Volume } from "../bells/soundPlayer.ts";
import { bell, JAKARTA, makeComputer, MONDAY, publish, TUESDAY } from "../computer.testkit.ts";
import { type Command, Snapshot } from "./contract.ts";
import { Screen } from "./screen.ts";

const encodeSnapshot = Schema.encodeEffect(Schema.fromJsonString(Snapshot));
const decodeSnapshot = Schema.decodeEffect(Schema.fromJsonString(Snapshot));

const snapshot = Effect.flatMap(Screen, (screen) => screen.snapshot);
const run = Effect.fnUntraced(function* (command: Command) {
  yield* (yield* Screen).run(command);
});

const EMPTY = everyDay((): ReadonlyArray<Bell> => []);

/** Today as a list on the screen, such as `06:45 Masuk rang`. */
const today = Effect.map(snapshot, (shown) =>
  shown.today.map(({ time, name, status, problem }) =>
    [time, name, status, ...(problem === null ? [] : [problem])].join(" "),
  ),
);

layer(NodeServices.layer)("Screen", (it) => {
  it.effect("shows an empty week on the first run", () =>
    Effect.gen(function* () {
      const { runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:40`);
      yield* Effect.gen(function* () {
        assert.strictEqual((yield* snapshot).minute, `${MONDAY} 06:40`);
        // The first snapshot made Genta look for the speaker.
        assert.deepStrictEqual(yield* snapshot, {
          minute: LocalMinute.make(`${MONDAY} 06:40`),
          today: [],
          next: null,
          live: EMPTY,
          draft: EMPTY,
          sounding: false,
          muted: false,
          volume: Volume.make(100),
          speaker: "present",
          health: { _tag: "Working" },
          sounds: { usual: { live: null, draft: null }, added: [], heard: null },
          calendar: {
            live: NO_DATES,
            draft: NO_DATES,
            today: { _tag: "Usual" },
            tomorrow: { _tag: "Usual" },
            ifPublished: { day: { _tag: "Usual" }, lost: [], gained: [], otherSound: [] },
            ended: null,
          },
        });
        yield* run({ _tag: "Publish" });
        yield* run({ _tag: "DiscardDraft" });
        assert.deepStrictEqual((yield* snapshot).draft, EMPTY);
      }).pipe(runGenta);
    }),
  );

  it.effect("rings the old week until the draft is published", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      const old = { ...EMPTY, monday: [bell("06:45", "Lama", "lama.mp3"), bell("06:50")] };
      const edited = { ...EMPTY, monday: [bell("06:47", "Baru", "baru.mp3")] };
      yield* Effect.gen(function* () {
        yield* run({ _tag: "SaveDraft", week: old });
        assert.deepStrictEqual((yield* snapshot).live, EMPTY);
        yield* run({ _tag: "Publish" });
        yield* run({ _tag: "SaveDraft", week: edited });
        const shown = yield* snapshot;
        assert.deepStrictEqual(shown.live, old);
        assert.deepStrictEqual(shown.draft, edited);
        yield* TestClock.adjust("80 seconds");
        assert.deepStrictEqual(computer.heard, [`${MONDAY} 06:45 lama.mp3`]);
      }).pipe(runGenta);

      yield* Effect.gen(function* () {
        assert.deepStrictEqual((yield* snapshot).draft, edited);
        yield* run({ _tag: "Publish" });
        assert.deepStrictEqual((yield* snapshot).live, edited);
        yield* TestClock.adjust("6 minutes");
        assert.deepStrictEqual(computer.heard, [
          `${MONDAY} 06:45 lama.mp3`,
          `${MONDAY} 06:47 baru.mp3`,
        ]);
      }).pipe(runGenta);
    }),
  );

  it.effect("sets the draft back to the live week", () =>
    Effect.gen(function* () {
      const { runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      yield* Effect.gen(function* () {
        const live = { ...EMPTY, monday: [bell("06:45")], friday: [bell("07:00", "Senam")] };
        yield* run({ _tag: "SaveDraft", week: live });
        yield* run({ _tag: "Publish" });
        yield* run({ _tag: "SaveDraft", week: { ...live, friday: [] } });
        yield* run({ _tag: "DiscardDraft" });
        const shown = yield* snapshot;
        assert.deepStrictEqual(shown.live, live);
        assert.deepStrictEqual(shown.draft, live);
      }).pipe(runGenta);
    }),
  );

  it.effect("shows what became of each bell of today, in time order", () =>
    Effect.gen(function* () {
      const { computer, runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      yield* Effect.gen(function* () {
        yield* publish({
          monday: [
            bell("06:55", "Pulang"),
            bell("06:45", "Masuk"),
            bell("06:47", "Doa"),
            bell("06:49", "Senam"),
            bell("06:51", "Mulai"),
          ],
        });
        yield* TestClock.adjust("65 seconds");
        assert.deepStrictEqual(yield* today, [
          "06:45 Masuk ringing",
          "06:47 Doa coming",
          "06:49 Senam coming",
          "06:51 Mulai coming",
          "06:55 Pulang coming",
        ]);
        yield* run({ _tag: "Stop" });
        yield* setWallClock(`${MONDAY} 06:48`);
        computer.speaker = false;
        yield* TestClock.adjust("70 seconds");
        assert.deepStrictEqual(yield* today, [
          "06:45 Masuk interrupted",
          "06:47 Doa missed",
          "06:49 Senam coming no-speaker",
          "06:51 Mulai coming",
          "06:55 Pulang coming",
        ]);
        yield* TestClock.adjust("1 minute");
        yield* run({ _tag: "SetMuted", muted: true });
        yield* TestClock.adjust("2 minutes");
        yield* run({ _tag: "SetMuted", muted: false });
        assert.deepStrictEqual(yield* today, [
          "06:45 Masuk interrupted",
          "06:47 Doa missed",
          "06:49 Senam missed no-speaker",
          "06:51 Mulai muted",
          "06:55 Pulang coming",
        ]);
      }).pipe(runGenta);
    }),
  );

  it.effect("shows the next bell that will ring, also on a later day", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      yield* Effect.gen(function* () {
        const next = Effect.map(snapshot, (shown) =>
          shown.next === null ? null : `${shown.next.minute} ${shown.next.name}`,
        );
        yield* publish({ monday: [bell("06:45", "Masuk"), bell("06:46", "Doa")] });
        assert.strictEqual(yield* next, `${MONDAY} 06:45 Masuk`);
        yield* run({ _tag: "SetMuted", muted: true });
        assert.strictEqual(yield* next, "2027-01-25 06:45 Masuk");
        yield* run({ _tag: "SetMuted", muted: false });

        computer.speaker = false;
        yield* TestClock.adjust("65 seconds");
        assert.strictEqual(yield* next, `${MONDAY} 06:45 Masuk`);
        computer.speaker = true;
        yield* TestClock.adjust("4 seconds");
        assert.strictEqual(yield* next, `${MONDAY} 06:46 Doa`);
        yield* TestClock.adjust("2 minutes");
        assert.strictEqual(yield* next, "2027-01-25 06:45 Masuk");
      }).pipe(runGenta);
    }),
  );

  it.effect("does not announce a bell whose minute is over under a wrong clock", () =>
    Effect.gen(function* () {
      const { runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${TUESDAY} 06:44`);
      yield* Effect.gen(function* () {
        yield* publish({ tuesday: [bell("06:45", "Masuk"), bell("06:47", "Doa")] });
        yield* TestClock.adjust("80 seconds");
        yield* setWallClock(`${MONDAY} 08:00`);
        yield* TestClock.adjust("10 seconds");
        assert.strictEqual((yield* snapshot).next?.minute, `${TUESDAY} 06:47`);
      }).pipe(runGenta);
    }),
  );

  it.effect("keeps today in time order when a later bell rang under a wrong clock", () =>
    Effect.gen(function* () {
      const { runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${MONDAY} 06:46`);
      yield* Effect.gen(function* () {
        yield* publish({ monday: [bell("06:45", "Masuk"), bell("06:47", "Doa")] });
        yield* TestClock.adjust("80 seconds");
        yield* setWallClock(`${MONDAY} 06:44`);
        yield* TestClock.adjust("10 seconds");
        assert.deepStrictEqual(yield* today, ["06:45 Masuk coming", "06:47 Doa rang"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("rings, stops, and mutes by hand", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:40`);
      computer.soundLength = Duration.minutes(1);
      yield* Effect.gen(function* () {
        yield* run({ _tag: "SetVolume", volume: Volume.make(20) });
        yield* run({ _tag: "SetMuted", muted: true });
        yield* run({ _tag: "RingNow" });
        const playing = yield* snapshot;
        assert.isTrue(playing.sounding);
        assert.isTrue(playing.muted);
        assert.strictEqual(playing.volume, 20);
        assert.deepStrictEqual(playing.today, []);
        yield* run({ _tag: "Stop" });
        assert.isFalse((yield* snapshot).sounding);
        assert.deepStrictEqual(computer.volumes, [20]);
      }).pipe(runGenta);
      assert.isTrue((yield* runGenta(snapshot)).muted);
    }),
  );

  it.effect("shows a bell that came due at volume 0 as muted, and still names the next one", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      yield* Effect.gen(function* () {
        yield* publish({ monday: [bell("06:45", "Masuk"), bell("06:47", "Doa")] });
        yield* run({ _tag: "SetVolume", volume: Volume.make(0) });
        yield* run({ _tag: "RingNow" });
        yield* TestClock.adjust("65 seconds");
        const shown = yield* snapshot;
        assert.isFalse(shown.muted);
        assert.strictEqual(shown.next?.name, "Doa");
        assert.deepStrictEqual(yield* today, ["06:45 Masuk muted", "06:47 Doa coming"]);
        assert.deepStrictEqual(computer.heard, []);
      }).pipe(runGenta);
    }),
  );

  it.effect("ends the mute at midnight", () =>
    Effect.gen(function* () {
      const { runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 23:59`);
      yield* Effect.gen(function* () {
        yield* run({ _tag: "SetMuted", muted: true });
        assert.isTrue((yield* snapshot).muted);
        yield* TestClock.adjust("1 minute");
        assert.isFalse((yield* snapshot).muted);
      }).pipe(runGenta);
    }),
  );

  it.effect("names the next bell of a day that was muted under a wrong date", () =>
    Effect.gen(function* () {
      const { runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${TUESDAY} 06:00`);
      yield* Effect.gen(function* () {
        yield* publish({ tuesday: [bell("06:45")] });
        yield* run({ _tag: "SetMuted", muted: true });
        // The timers stand still, so no look has seen the new date.
        yield* setWallClock(`${MONDAY} 07:00`);
        const shown = yield* snapshot;
        assert.isFalse(shown.muted);
        assert.strictEqual(shown.next?.minute, `${TUESDAY} 06:45`);
      }).pipe(runGenta);
    }),
  );

  it.effect("says why a command failed", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:40`);
      yield* Effect.gen(function* () {
        computer.speaker = false;
        assert.strictEqual((yield* Effect.flip(run({ _tag: "RingNow" }))).reason, "no-speaker");
        computer.speaker = true;
        computer.unplayable.add(null);
        const damaged = yield* Effect.flip(run({ _tag: "RingNow" }));
        assert.strictEqual(damaged.reason, "sound-unplayable");

        yield* (yield* SqlClient.SqlClient)`
          CREATE TRIGGER disk_full BEFORE UPDATE ON engine
          BEGIN SELECT RAISE(FAIL, 'disk full'); END`;
        const full = yield* Effect.flip(run({ _tag: "SetVolume", volume: Volume.make(20) }));
        assert.strictEqual(full.reason, "not-saved");
        assert.strictEqual((yield* snapshot).volume, 100);
      }).pipe(runGenta);
    }),
  );

  it.effect("saves nothing of a draft that fails half way", () =>
    Effect.gen(function* () {
      const { runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:40`);
      yield* Effect.gen(function* () {
        yield* (yield* SqlClient.SqlClient)`
          CREATE TRIGGER disk_full BEFORE INSERT ON schedule
          BEGIN SELECT RAISE(FAIL, 'disk full'); END`;
        yield* Effect.flip(run({ _tag: "SaveDraft", week: { ...EMPTY, monday: [bell("06:45")] } }));
        const plans = yield* (yield* SqlClient.SqlClient)`SELECT id FROM day_plan`;
        assert.lengthOf(plans, 0);
      }).pipe(runGenta);
    }),
  );

  it.effect("writes nothing for a snapshot, even when the loop is behind the clock", () =>
    Effect.gen(function* () {
      const { runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const writes = sql`SELECT total_changes() AS writes`;
        yield* publish({ monday: [bell("06:45", "Masuk"), bell("06:47", "Doa")] });
        yield* TestClock.adjust("10 seconds");
        // The timers stand still, so no look records the bell.
        yield* setWallClock(`${MONDAY} 06:46`);
        const before = yield* writes;
        assert.deepStrictEqual(yield* today, ["06:45 Masuk coming", "06:47 Doa coming"]);
        assert.strictEqual((yield* snapshot).next?.name, "Doa");
        yield* snapshot;
        assert.deepStrictEqual(yield* writes, before);
        yield* (yield* RingRecord).catchUp;
        assert.notDeepEqual(yield* writes, before);
      }).pipe(runGenta);
    }),
  );

  it.effect("survives the way to the window as text", () =>
    Effect.gen(function* () {
      const { runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* publish({ monday: [bell("06:45", "Masuk", "masuk.mp3")] });
        yield* sql`
          CREATE TRIGGER disk_full BEFORE INSERT ON ring
          BEGIN SELECT RAISE(FAIL, 'disk full'); END`;
        yield* TestClock.adjust("70 seconds");
        const shown = yield* snapshot;
        assert.strictEqual(shown.health._tag, "Failing");
        assert.deepStrictEqual(yield* decodeSnapshot(yield* encodeSnapshot(shown)), shown);
      }).pipe(runGenta);
    }),
  );
});
