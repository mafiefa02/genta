import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, layer } from "@effect/vitest";
import * as ByteSize from "effect/ByteSize";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { type Bell, everyDay, SHIPPED_BELL } from "../bells/schedule.ts";
import { SoundFile, Volume } from "../bells/soundPlayer.ts";
import {
  bell,
  DAMAGED,
  JAKARTA,
  makeComputer,
  MONDAY,
  publish,
  withSound,
} from "../computer.testkit.ts";
import { LARGEST } from "../sound/soundFolder.ts";
import type { Command } from "./contract.ts";
import { Screen } from "./screen.ts";

const EMPTY = everyDay((): ReadonlyArray<Bell> => []);

const snapshot = Effect.flatMap(Screen, (screen) => screen.snapshot);
const sounds = Effect.map(snapshot, (shown) => shown.sounds);
const run = Effect.fnUntraced(function* (command: Command) {
  yield* (yield* Screen).run(command);
});
const chooseUsual = Effect.fnUntraced(function* (sound: string | null) {
  yield* (yield* Screen).sounds.chooseUsual(sound === null ? null : SoundFile.make(sound));
});
const hear = Effect.fnUntraced(function* (sound: string | null) {
  yield* (yield* Screen).sounds.hear(sound === null ? null : SoundFile.make(sound));
});
const add = Effect.fnUntraced(function* (file: string) {
  return yield* (yield* Screen).sounds.add(file);
});
const remove = Effect.fnUntraced(function* (sound: string) {
  yield* (yield* Screen).sounds.remove(SoundFile.make(sound));
});

/** The sounds that a person brought in as lines, such as `lagu.mp3 live 2 draft 0 used missing`. */
const added = Effect.map(sounds, (shown) =>
  shown.added.map(({ sound, bells, isUsed, isMissing }) =>
    [
      `${sound} live ${bells.live} draft ${bells.draft}`,
      ...(isUsed ? ["used"] : []),
      ...(isMissing ? ["missing"] : []),
    ].join(" "),
  ),
);

/** Why Genta did not do it. Fails when Genta did. */
const refusal = Effect.fnUntraced(function* <A, R>(
  ask: Effect.Effect<A, { readonly why: string } | { readonly reason: string }, R>,
) {
  const error = yield* Effect.flip(ask);
  return "why" in error ? error.why : error.reason;
});

layer(NodeServices.layer)("the usual sound", (it) => {
  it.effect("rings the old usual sound until the new one is published", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      yield* Effect.gen(function* () {
        yield* run({
          _tag: "SaveDraft",
          week: {
            ...EMPTY,
            monday: [
              bell("06:45", "Mulai"),
              bell("06:47", "Jeda"),
              bell("06:49", "Lanjut"),
              withSound(SHIPPED_BELL, bell("06:51", "Selesai")),
              bell("06:53", "Pulang", "pulang.mp3"),
            ],
          },
        });
        yield* run({ _tag: "Publish" });
        yield* chooseUsual("lagu.mp3");
        assert.deepStrictEqual((yield* sounds).usual, {
          live: null,
          draft: SoundFile.make("lagu.mp3"),
        });
        yield* TestClock.adjust("150 seconds");
        yield* run({ _tag: "RingNow" });
        assert.deepStrictEqual(computer.heard, [
          `${MONDAY} 06:45 built-in`,
          `${MONDAY} 06:46 built-in`,
        ]);
      }).pipe(runGenta);

      yield* Effect.gen(function* () {
        yield* TestClock.adjust("40 seconds");
        yield* run({ _tag: "Publish" });
        assert.deepStrictEqual((yield* sounds).usual, {
          live: SoundFile.make("lagu.mp3"),
          draft: SoundFile.make("lagu.mp3"),
        });
        yield* TestClock.adjust("7 minutes");
        assert.deepStrictEqual(computer.heard.slice(2), [
          `${MONDAY} 06:47 built-in`,
          `${MONDAY} 06:49 lagu.mp3`,
          `${MONDAY} 06:51 built-in`,
          `${MONDAY} 06:53 pulang.mp3`,
        ]);
      }).pipe(runGenta);
    }),
  );

  it.effect(
    "publishes the usual sound together with the bells, and keeps each when the other changes",
    () =>
      Effect.gen(function* () {
        const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
        yield* Effect.gen(function* () {
          yield* chooseUsual("lagu.mp3");
          yield* run({ _tag: "SaveDraft", week: { ...EMPTY, monday: [bell("06:45")] } });
          yield* chooseUsual("denting.mp3");
          const waiting = yield* snapshot;
          assert.deepStrictEqual(waiting.live, EMPTY);
          assert.strictEqual(waiting.sounds.usual.live, null);
          assert.deepStrictEqual(waiting.draft.monday, [bell("06:45")]);
          yield* run({ _tag: "Publish" });
          yield* TestClock.adjust("80 seconds");
          assert.deepStrictEqual(computer.heard, [`${MONDAY} 06:45 denting.mp3`]);
        }).pipe(runGenta);
      }),
  );

  it.effect("sets the draft back to the live usual sound, and keeps what each bell says", () =>
    Effect.gen(function* () {
      const { runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      yield* Effect.gen(function* () {
        const monday = [
          bell("06:45"),
          withSound(SHIPPED_BELL, bell("06:47")),
          bell("06:49", "Masuk", "lagu.mp3"),
        ];
        yield* publish({ monday }, SoundFile.make("lagu.mp3"));
        yield* chooseUsual(null);
        yield* run({ _tag: "SaveDraft", week: EMPTY });
        yield* run({ _tag: "DiscardDraft" });
        const shown = yield* snapshot;
        assert.deepStrictEqual(shown.live.monday, monday);
        assert.deepStrictEqual(shown.draft.monday, monday);
        assert.deepStrictEqual(shown.sounds.usual, {
          live: SoundFile.make("lagu.mp3"),
          draft: SoundFile.make("lagu.mp3"),
        });
      }).pipe(runGenta);
    }),
  );

  it.effect("rings an installation from before the usual sound as it did", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      const monday = [bell("06:45"), bell("06:47", "Doa", "doa.mp3"), bell("06:49")];
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* publish({ monday });
        yield* run({ _tag: "SaveDraft", week: { ...EMPTY, monday: monday.slice(1) } });
        // What the version before the usual sound left on the disk.
        yield* sql`ALTER TABLE schedule DROP COLUMN sound`;
        yield* sql`ALTER TABLE engine DROP COLUMN usual_sound`;
        yield* sql`ALTER TABLE engine DROP COLUMN published_week`;
        yield* sql`ALTER TABLE schedule DROP COLUMN calendar`;
        yield* sql`ALTER TABLE engine DROP COLUMN live_calendar`;
        yield* sql`ALTER TABLE engine DROP COLUMN published_calendar`;
        yield* sql`ALTER TABLE engine DROP COLUMN ended_row`;
        yield* sql`DELETE FROM effect_sql_migrations WHERE migration_id >= 4`;
      }).pipe(runGenta);

      yield* Effect.gen(function* () {
        const shown = yield* snapshot;
        assert.deepStrictEqual(shown.live.monday, monday);
        assert.deepStrictEqual(shown.draft.monday, monday.slice(1));
        assert.deepStrictEqual(shown.sounds.usual, { live: null, draft: null });
        yield* TestClock.adjust("6 minutes");
        assert.deepStrictEqual(computer.heard, [
          `${MONDAY} 06:45 built-in`,
          `${MONDAY} 06:47 doa.mp3`,
          `${MONDAY} 06:49 built-in`,
        ]);
      }).pipe(runGenta);
    }),
  );

  it.effect("names the other sound of a bell of today, also after the bell rang", () =>
    Effect.gen(function* () {
      const { runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      yield* Effect.gen(function* () {
        yield* publish(
          {
            monday: [
              bell("06:45", "Mulai"),
              bell("06:46", "Jeda", "denting.mp3"),
              withSound(SHIPPED_BELL, bell("06:47", "Lanjut")),
              bell("06:48", "Selesai", "lagu.mp3"),
            ],
          },
          SoundFile.make("lagu.mp3"),
        );
        const others = Effect.map(snapshot, ({ today }) =>
          today.map((each) => ("otherSound" in each ? each.otherSound : "usual")),
        );
        const expected = ["usual", "denting.mp3", null, "usual"];
        assert.deepStrictEqual(yield* others, expected);
        yield* TestClock.adjust("5 minutes");
        assert.deepStrictEqual(yield* others, expected);
      }).pipe(runGenta);
    }),
  );
});

layer(NodeServices.layer)("ringing by hand", (it) => {
  it.effect("plays the live usual sound, and the shipped bell when its file is missing", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:40`);
      yield* Effect.gen(function* () {
        yield* publish({}, SoundFile.make("lagu.mp3"));
        yield* run({ _tag: "RingNow" });
        assert.strictEqual((yield* sounds).heard, null);
        yield* run({ _tag: "Stop" });
        computer.unplayable.add("lagu.mp3");
        yield* run({ _tag: "RingNow" });
        assert.isTrue((yield* snapshot).sounding);
        assert.deepStrictEqual(computer.heard, [
          `${MONDAY} 06:40 lagu.mp3`,
          `${MONDAY} 06:40 built-in`,
        ]);
      }).pipe(runGenta);
    }),
  );
});

layer(NodeServices.layer)("hearing a sound", (it) => {
  it.effect("plays it at Genta's volume without a record, says which one it is, and stops it", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:40`);
      yield* Effect.gen(function* () {
        yield* run({ _tag: "SetVolume", volume: Volume.make(35) });
        yield* hear("lagu.mp3");
        const playing = yield* snapshot;
        assert.isTrue(playing.sounding);
        assert.deepStrictEqual(playing.sounds.heard, { sound: SoundFile.make("lagu.mp3") });
        assert.deepStrictEqual(playing.today, []);
        assert.deepStrictEqual(computer.volumes, [35]);
        yield* run({ _tag: "Stop" });
        const silent = yield* snapshot;
        assert.isFalse(silent.sounding);
        assert.strictEqual(silent.sounds.heard, null);
        assert.deepStrictEqual(computer.cut, ["lagu.mp3"]);

        yield* hear(null);
        assert.deepStrictEqual((yield* sounds).heard, { sound: null });
        yield* TestClock.adjust("11 seconds");
        assert.strictEqual((yield* sounds).heard, null);
      }).pipe(runGenta);
    }),
  );

  it.effect("ends the sound that is heard before another one starts", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:40`);
      computer.stopping = Duration.seconds(1);
      yield* Effect.gen(function* () {
        yield* hear("lagu.mp3");
        const second = yield* Effect.forkChild(hear("denting.mp3"));
        yield* TestClock.adjust("500 millis");
        assert.lengthOf(computer.heard, 1);
        yield* TestClock.adjust("500 millis");
        yield* Fiber.join(second);
        assert.deepStrictEqual(computer.cut, ["lagu.mp3"]);
        assert.deepStrictEqual((yield* sounds).heard, { sound: SoundFile.make("denting.mp3") });
        // Genta waits for silence before it ends, and the clock of the test stands still then.
        computer.stopping = Duration.zero;
      }).pipe(runGenta);
    }),
  );

  it.effect("gives way to a bell that is due, and never to the other way round", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      computer.stopping = Duration.seconds(3);
      yield* Effect.gen(function* () {
        yield* publish({ monday: [bell("06:45", "Masuk", "masuk.mp3")] });
        yield* TestClock.adjust("55 seconds");
        yield* hear("lagu.mp3");
        yield* TestClock.adjust("9 seconds");
        assert.deepStrictEqual(computer.cut, ["lagu.mp3"]);
        assert.deepStrictEqual(computer.heard.slice(1), [`${MONDAY} 06:45 masuk.mp3`]);
        assert.strictEqual((yield* sounds).heard, null);

        yield* hear("lagu.mp3");
        yield* (yield* Screen).sounds.stopHearing;
        assert.isTrue((yield* snapshot).sounding);
        yield* TestClock.adjust("20 seconds");
        assert.lengthOf(computer.heard, 2);
        assert.strictEqual((yield* snapshot).today[0]?.status, "rang");
      }).pipe(runGenta);
    }),
  );

  it.effect("does not take the turn of a bell that is rung by hand", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:40`);
      yield* Effect.gen(function* () {
        yield* run({ _tag: "RingNow" });
        yield* hear("lagu.mp3");
        assert.deepStrictEqual(computer.heard, [`${MONDAY} 06:40 built-in`]);
        assert.strictEqual((yield* sounds).heard, null);
      }).pipe(runGenta);
    }),
  );

  it.effect("makes no sound and opens no window at volume 0", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:40`);
      yield* Effect.gen(function* () {
        yield* run({ _tag: "SetVolume", volume: Volume.make(0) });
        yield* hear("lagu.mp3");
        assert.isFalse((yield* snapshot).sounding);
        assert.deepStrictEqual(computer.asked, []);
      }).pipe(runGenta);
    }),
  );

  it.effect("says that a sound cannot play, and lets nothing stand in for it", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:40`);
      computer.unplayable.add("lagu.mp3");
      yield* Effect.gen(function* () {
        assert.strictEqual(yield* refusal(hear("lagu.mp3")), "sound-unplayable");
        assert.deepStrictEqual(computer.heard, []);
      }).pipe(runGenta);
    }),
  );
});

layer(NodeServices.layer)("the sounds that a person brings in", (it) => {
  it.effect("keeps a copy, which plays after the original is gone", () =>
    Effect.gen(function* () {
      const { computer, makeFile, runGenta, soundsFolder } = yield* makeComputer(
        JAKARTA,
        `${MONDAY} 06:44`,
      );
      const fs = yield* FileSystem.FileSystem;
      const file = yield* makeFile("Lagu istirahat.mp3", "song");
      yield* Effect.gen(function* () {
        assert.strictEqual(yield* add(file), "Lagu istirahat.mp3");
        yield* fs.remove(file);
        assert.deepStrictEqual(yield* added, ["Lagu istirahat.mp3 live 0 draft 0"]);
        assert.deepStrictEqual(yield* fs.readDirectory(soundsFolder), ["Lagu istirahat.mp3"]);
        assert.deepStrictEqual(computer.heard, []);
        assert.strictEqual(computer.openWindows, 0);
        yield* publish({ monday: [bell("06:45", "Jeda", "Lagu istirahat.mp3")] });
        yield* TestClock.adjust("80 seconds");
        assert.deepStrictEqual(computer.heard, [`${MONDAY} 06:45 Lagu istirahat.mp3`]);
      }).pipe(runGenta);
    }),
  );

  it.effect("refuses what it cannot play or keep, and leaves nothing behind", () =>
    Effect.gen(function* () {
      const { computer, makeFile, runGenta, soundsFolder } = yield* makeComputer(
        JAKARTA,
        `${MONDAY} 06:44`,
      );
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const damaged = yield* makeFile("rusak.mp3", DAMAGED);
      const text = yield* makeFile("catatan.txt", "notes");
      const control = yield* makeFile("lagu\n.mp3", "song");
      const huge = yield* makeFile("rekaman.wav", "");
      yield* fs.truncate(huge, ByteSize.toNumberUnsafe(LARGEST) + 1);
      const fine = yield* makeFile("lagu.mp3", "song");
      yield* Effect.gen(function* () {
        assert.strictEqual(yield* refusal(add(damaged)), "unplayable");
        assert.strictEqual(yield* refusal(add(text)), "unplayable");
        assert.strictEqual(yield* refusal(add(control)), "bad-name");
        assert.strictEqual(yield* refusal(add(huge)), "too-large");
        assert.strictEqual(
          yield* refusal(add(path.join(path.dirname(fine), "x.mp3"))),
          "not-saved",
        );
        computer.speaker = false;
        assert.strictEqual(yield* refusal(add(fine)), "no-speaker");
        assert.deepStrictEqual(yield* added, []);
        assert.deepStrictEqual(yield* fs.readDirectory(soundsFolder), []);
      }).pipe(runGenta);
    }),
  );

  it.effect("gives another file with a taken name a name of its own", () =>
    Effect.gen(function* () {
      const { makeFile, runGenta, soundsFolder } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      yield* Effect.gen(function* () {
        const names = yield* Effect.forEach(
          [
            ["lagu.mp3", "one"],
            ["lagu.mp3", "two"],
            ["Lagu.MP3", "three"],
            ["lagu.wav", "one, as a WAV"],
            // The first two again.
            ["lagu.mp3", "one"],
            ["lagu.mp3", "two"],
          ] as const,
          ([name, content]) => Effect.flatMap(makeFile(name, content), add),
        );
        assert.deepStrictEqual(names, [
          "lagu.mp3",
          "lagu (2).mp3",
          "Lagu (3).MP3",
          "lagu (4).wav",
          "lagu.mp3",
          "lagu (2).mp3",
        ]);
        assert.lengthOf(yield* added, 4);
        assert.strictEqual(yield* fs.readFileString(path.join(soundsFolder, "lagu.mp3")), "one");
      }).pipe(runGenta);
    }),
  );

  it.effect("tells two large files apart by their last byte", () =>
    Effect.gen(function* () {
      const { makeFile, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      const content = new Uint8Array(300_000).fill(1);
      yield* Effect.gen(function* () {
        yield* add(yield* makeFile("lagu.mp3", content));
        assert.strictEqual(yield* add(yield* makeFile("lagu.mp3", content)), "lagu.mp3");
        const other = content.with(content.length - 1, 2);
        assert.strictEqual(yield* add(yield* makeFile("lagu.mp3", other)), "lagu (2).mp3");
      }).pipe(runGenta);
    }),
  );

  it.effect(
    "shows a lost file and its bells before any is due, until the file is added again",
    () =>
      Effect.gen(function* () {
        const { computer, loseSound, makeFile, runGenta } = yield* makeComputer(
          JAKARTA,
          `${MONDAY} 06:44`,
        );
        const file = yield* makeFile("lagu.mp3", "song");
        yield* Effect.gen(function* () {
          yield* add(file);
          yield* add(yield* makeFile("lain.mp3", "other"));
          yield* publish(
            {
              monday: [bell("06:45"), bell("06:47", "Jeda", "lagu.mp3")],
              tuesday: [bell("07:00")],
            },
            SoundFile.make("lain.mp3"),
          );
          yield* loseSound("lagu.mp3");
          assert.deepStrictEqual(yield* added, [
            "lagu.mp3 live 1 draft 1 used missing",
            "lain.mp3 live 2 draft 2 used",
          ]);
          yield* TestClock.adjust("200 seconds");
          assert.deepStrictEqual(computer.heard, [
            `${MONDAY} 06:45 lain.mp3`,
            `${MONDAY} 06:47 built-in`,
          ]);
          assert.strictEqual((yield* snapshot).today[1]?.problem, "sound-unplayable");

          computer.unplayable.clear();
          assert.strictEqual(yield* add(yield* makeFile("LAGU.mp3", "song")), "lagu.mp3");
          assert.strictEqual((yield* added)[0], "lagu.mp3 live 1 draft 1 used");
        }).pipe(runGenta);
      }),
  );

  it.effect("removes a sound only when neither the draft nor the live side names it", () =>
    Effect.gen(function* () {
      const { makeFile, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      yield* Effect.gen(function* () {
        yield* Effect.forEach(["draf.mp3", "hidup.mp3", "bebas.mp3", "biasa.mp3"], (name) =>
          Effect.flatMap(makeFile(name, name), add),
        );
        yield* run({
          _tag: "SaveDraft",
          week: { ...EMPTY, monday: [bell("06:50", "Jeda", "hidup.mp3")] },
        });
        yield* run({ _tag: "Publish" });
        yield* chooseUsual("biasa.mp3");
        yield* run({
          _tag: "SaveDraft",
          week: { ...EMPTY, monday: [bell("06:50", "Jeda", "draf.mp3")] },
        });
        assert.deepStrictEqual(yield* added, [
          "bebas.mp3 live 0 draft 0",
          "biasa.mp3 live 0 draft 0 used",
          "draf.mp3 live 0 draft 1 used",
          "hidup.mp3 live 1 draft 0 used",
        ]);
        assert.strictEqual(yield* refusal(remove("draf.mp3")), "in-use");
        assert.strictEqual(yield* refusal(remove("hidup.mp3")), "in-use");
        assert.strictEqual(yield* refusal(remove("biasa.mp3")), "in-use");
        assert.lengthOf(yield* added, 4);
        yield* remove("bebas.mp3");
        yield* run({ _tag: "Publish" });
        yield* remove("hidup.mp3");
        assert.deepStrictEqual(yield* added, [
          "biasa.mp3 live 0 draft 0 used",
          "draf.mp3 live 1 draft 1 used",
        ]);
      }).pipe(runGenta);
    }),
  );

  it.effect("silences a sound that it removes, and no other", () =>
    Effect.gen(function* () {
      const { computer, makeFile, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      yield* Effect.gen(function* () {
        yield* add(yield* makeFile("satu.mp3", "one"));
        yield* add(yield* makeFile("dua.mp3", "two"));
        yield* hear("satu.mp3");
        yield* remove("dua.mp3");
        assert.isTrue((yield* snapshot).sounding);
        yield* remove("satu.mp3");
        assert.isFalse((yield* snapshot).sounding);
        assert.deepStrictEqual(computer.cut, ["satu.mp3"]);
        assert.deepStrictEqual(yield* added, []);
      }).pipe(runGenta);
    }),
  );
});
