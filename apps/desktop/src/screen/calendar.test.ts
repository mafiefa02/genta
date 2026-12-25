import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { type DayKind } from "../bells/calendar.ts";
import { type Calendar, CalendarRowId, everyDay, NO_DATES } from "../bells/schedule.ts";
import { SoundFile } from "../bells/soundPlayer.ts";
import {
  bell,
  calendarOf,
  dayOff,
  JAKARTA,
  makeComputer,
  MONDAY,
  otherBells,
  TUESDAY,
  WEDNESDAY,
} from "../computer.testkit.ts";
import { type Command, Snapshot } from "./contract.ts";
import { Screen } from "./screen.ts";
import { makeWindowLink } from "./windowLink.ts";

const SUNDAY = "2027-01-17";
const THURSDAY = "2027-01-21";

const USUAL = everyDay(() => [bell("06:45", "Masuk"), bell("06:50", "Pulang")]);
const OTHER = everyDay(() => [bell("06:47", "Puasa")]);

const encodeSnapshot = Schema.encodeEffect(Schema.fromJsonString(Snapshot));
const decodeSnapshot = Schema.decodeEffect(Schema.fromJsonString(Snapshot));

const snapshot = Effect.flatMap(Screen, (screen) => screen.snapshot);
const run = Effect.fnUntraced(function* (command: Command) {
  yield* (yield* Screen).run(command);
});
const saveCalendar = Effect.fnUntraced(function* (calendar: Calendar) {
  yield* (yield* Screen).calendar.save(calendar);
});
const endRow = Effect.fnUntraced(function* (name: string) {
  yield* (yield* Screen).calendar.endRow(CalendarRowId.make(name));
});
const undoEnd = Effect.flatMap(Screen, (screen) => screen.calendar.undoEnd);

/** Makes a week and a calendar live, as a person does. */
const goLive = Effect.fnUntraced(function* (calendar: Calendar, week = USUAL) {
  yield* run({ _tag: "SaveDraft", week });
  yield* saveCalendar(calendar);
  yield* run({ _tag: "Publish" });
});

const sayDay = (day: DayKind) =>
  day._tag === "Usual"
    ? "usual"
    : [day._tag, day.row.name, day.row.to, ...(day.isLastDay ? ["last day"] : [])].join(" ");

const sayRows = ({ rows }: Calendar) =>
  rows.map(({ name, from, to, bells }) => `${name} ${from} ${to}${bells === null ? "" : " bells"}`);

const live = Effect.map(snapshot, ({ calendar }) => sayRows(calendar.live));
const draft = Effect.map(snapshot, ({ calendar }) => sayRows(calendar.draft));
const today = Effect.map(snapshot, ({ calendar }) => sayDay(calendar.today));
const next = Effect.map(snapshot, (shown) => shown.next?.minute ?? null);

/** What a publish would do to the rest of today, such as `usual, lost 06:45 Masuk`. */
const ifPublished = Effect.map(snapshot, ({ calendar: { ifPublished: change } }) =>
  [
    sayDay(change.day),
    ...change.lost.map(({ time, name }) => `lost ${time} ${name}`),
    ...change.gained.map(({ time, name }) => `gained ${time} ${name}`),
    ...change.otherSound.map(({ time, name }) => `other sound ${time} ${name}`),
  ].join(", "),
);

layer(NodeServices.layer)("the calendar of the screen", (it) => {
  it.effect("lets a calendar wait, says what it would do to today, and makes it live", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      yield* Effect.gen(function* () {
        yield* goLive(NO_DATES);
        yield* TestClock.adjust("80 seconds");
        const calendar = calendarOf([
          otherBells("2027-01-25/2027-01-26", OTHER, "Jam Ramadan"),
          dayOff(`${MONDAY}/${TUESDAY}`, "Perawatan mesin"),
        ]);
        yield* saveCalendar(calendar);
        assert.deepStrictEqual(yield* live, []);
        assert.deepStrictEqual(yield* draft, [
          `Perawatan mesin ${MONDAY} ${TUESDAY}`,
          "Jam Ramadan 2027-01-25 2027-01-26 bells",
        ]);
        assert.strictEqual(yield* today, "usual");
        assert.strictEqual(yield* next, `${MONDAY} 06:50`);
        assert.strictEqual(
          yield* ifPublished,
          `DayOff Perawatan mesin ${TUESDAY}, lost 06:50 Pulang`,
        );

        yield* run({ _tag: "Publish" });
        const shown = yield* snapshot;
        assert.deepStrictEqual(shown.calendar.live, shown.calendar.draft);
        assert.strictEqual(sayDay(shown.calendar.today), `DayOff Perawatan mesin ${TUESDAY}`);
        assert.strictEqual(yield* ifPublished, `DayOff Perawatan mesin ${TUESDAY}`);
        assert.strictEqual(shown.next?.minute, `${WEDNESDAY} 06:45`);
        assert.deepStrictEqual(
          shown.today.map(({ time, status }) => `${time} ${status}`),
          ["06:45 rang"],
        );
        assert.deepStrictEqual(yield* decodeSnapshot(yield* encodeSnapshot(shown)), shown);
        yield* TestClock.adjust("6 minutes");
        assert.lengthOf(computer.heard, 1);
      }).pipe(runGenta);
    }),
  );

  it.effect("drops a waiting calendar with the rest of the draft", () =>
    Effect.gen(function* () {
      const { runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:40`);
      yield* Effect.gen(function* () {
        yield* goLive(calendarOf([dayOff(TUESDAY, "Cuti bersama")]));
        yield* run({ _tag: "SaveDraft", week: OTHER });
        yield* saveCalendar(calendarOf([dayOff(MONDAY)], { from: WEDNESDAY, bells: OTHER }));
        yield* run({ _tag: "DiscardDraft" });
        const { calendar, draft: week } = yield* snapshot;
        assert.deepStrictEqual(calendar.draft, calendar.live);
        assert.deepStrictEqual(sayRows(calendar.draft), [`Cuti bersama ${TUESDAY} ${TUESDAY}`]);
        assert.deepStrictEqual(week, USUAL);
      }).pipe(runGenta);
    }),
  );

  it.effect("names the bells of today that a change adds or gives another sound", () =>
    Effect.gen(function* () {
      const { runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:45`);
      yield* Effect.gen(function* () {
        yield* goLive(calendarOf([dayOff(MONDAY)]));
        yield* saveCalendar(NO_DATES);
        // The bell of the minute that has begun would stay silent.
        assert.strictEqual(yield* ifPublished, "usual, gained 06:50 Pulang");
        yield* run({ _tag: "Publish" });
        yield* (yield* Screen).sounds.chooseUsual(SoundFile.make("baru.mp3"));
        assert.strictEqual(yield* ifPublished, "usual, other sound 06:50 Pulang");
      }).pipe(runGenta);
    }),
  );

  it.effect("refuses two rows with bells on one date, says which two, and saves nothing", () =>
    Effect.gen(function* () {
      const { runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:40`);
      yield* Effect.gen(function* () {
        const ramadan = otherBells(`${MONDAY}/${WEDNESDAY}`, OTHER, "Jam Ramadan");
        const inside = dayOff(TUESDAY, "Cuti bersama");
        const after = otherBells(THURSDAY, OTHER, "Setengah hari");
        yield* saveCalendar(calendarOf([ramadan, inside, after]));
        assert.lengthOf(yield* draft, 3);

        const clash = otherBells(`${WEDNESDAY}/${THURSDAY}`, OTHER, "Jam ujian");
        const refused = yield* Effect.flip(saveCalendar(calendarOf([inside, clash, ramadan])));
        assert(refused._tag === "RowsOverlap");
        assert.deepStrictEqual(
          refused.rows.map(({ name }) => name),
          ["Jam ujian", "Jam Ramadan"],
        );
        assert.lengthOf(yield* draft, 3);
      }).pipe(runGenta);
    }),
  );

  it.effect("takes a row whose bells are all gone as a day off", () =>
    Effect.gen(function* () {
      const { runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:40`);
      yield* Effect.gen(function* () {
        yield* goLive(calendarOf([otherBells(MONDAY, {}, "Jam lain")]));
        assert.strictEqual(yield* today, `DayOff Jam lain ${MONDAY} last day`);
      }).pipe(runGenta);
    }),
  );

  it.effect("says what today and tomorrow are on the last days of rows", () =>
    Effect.gen(function* () {
      const { runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${SUNDAY} 06:40`);
      yield* Effect.gen(function* () {
        yield* goLive(
          calendarOf([
            otherBells(`${SUNDAY}/${TUESDAY}`, OTHER, "Jam Ramadan"),
            dayOff(TUESDAY, "Cuti"),
            dayOff(`${TUESDAY}/${THURSDAY}`, "Libur Lebaran"),
          ]),
        );
        const days = Effect.map(snapshot, ({ calendar }) => [
          sayDay(calendar.today),
          sayDay(calendar.tomorrow),
        ]);
        assert.deepStrictEqual(yield* days, [
          `OtherBells Jam Ramadan ${TUESDAY}`,
          `OtherBells Jam Ramadan ${TUESDAY}`,
        ]);
        yield* setWallClock(`${TUESDAY} 06:40`);
        assert.deepStrictEqual(yield* days, [
          `DayOff Libur Lebaran ${THURSDAY}`,
          `DayOff Libur Lebaran ${THURSDAY}`,
        ]);
        yield* setWallClock(`${THURSDAY} 06:40`);
        assert.deepStrictEqual(yield* days, [`DayOff Libur Lebaran ${THURSDAY} last day`, "usual"]);
        // Rows that are over leave the list.
        assert.lengthOf(yield* live, 1);
      }).pipe(runGenta);
    }),
  );

  it.effect("ends a day off at once, keeps what waits, and takes the end back", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${TUESDAY} 06:44`);
      yield* Effect.gen(function* () {
        const calendar = calendarOf([dayOff(`${MONDAY}/${WEDNESDAY}`, "Perawatan mesin")]);
        yield* goLive(calendar);
        yield* run({ _tag: "SaveDraft", week: OTHER });
        yield* TestClock.adjust("2 minutes");
        assert.deepStrictEqual(computer.heard, []);

        yield* endRow("Perawatan mesin");
        const ended = yield* snapshot;
        assert.strictEqual(sayDay(ended.calendar.today), "usual");
        assert.strictEqual(ended.next?.minute, `${TUESDAY} 06:50`);
        assert.strictEqual(ended.calendar.ended?.name, "Perawatan mesin");
        assert.deepStrictEqual(ended.live, USUAL);
        assert.deepStrictEqual(ended.draft, OTHER);
        assert.deepStrictEqual(ended.calendar.draft, ended.calendar.live);
        yield* TestClock.adjust("5 minutes");
        assert.deepStrictEqual(computer.heard, [`${TUESDAY} 06:50 built-in`]);

        yield* undoEnd;
        const undone = yield* snapshot;
        assert.strictEqual(sayDay(undone.calendar.today), `DayOff Perawatan mesin ${WEDNESDAY}`);
        assert.strictEqual(undone.next?.minute, `${THURSDAY} 06:45`);
        assert.deepStrictEqual(undone.calendar.live, calendar);
        assert.deepStrictEqual(undone.calendar.draft, calendar);
        assert.isNull(undone.calendar.ended);
        assert.deepStrictEqual(undone.draft, OTHER);
        // The bell that rang in between stays in the record, and the silent one never gets there.
        assert.deepStrictEqual(
          undone.today.map(({ time, status }) => `${time} ${status}`),
          ["06:50 rang"],
        );
      }).pipe(runGenta);
    }),
  );

  it.effect("ends a stretch on its first day, across a restart, and never by a later publish", () =>
    Effect.gen(function* () {
      const { computer, runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      yield* Effect.andThen(
        goLive(calendarOf([otherBells(`${MONDAY}/${WEDNESDAY}`, OTHER, "Jam Ramadan")])),
        endRow("Jam Ramadan"),
      ).pipe(runGenta);
      yield* Effect.gen(function* () {
        yield* TestClock.adjust("8 minutes");
        assert.deepStrictEqual(computer.heard, [
          `${MONDAY} 06:45 built-in`,
          `${MONDAY} 06:50 built-in`,
        ]);
        assert.deepStrictEqual([yield* live, yield* draft], [[], []]);
        yield* setWallClock(`${TUESDAY} 06:40`);
        yield* undoEnd;
        assert.strictEqual(yield* today, `OtherBells Jam Ramadan ${WEDNESDAY}`);

        yield* endRow("Jam Ramadan");
        yield* run({ _tag: "Publish" });
        assert.strictEqual(yield* today, "usual");
        assert.isNull((yield* snapshot).calendar.ended);
        assert.strictEqual((yield* Effect.flip(undoEnd))._tag, "CalendarOutdated");
      }).pipe(runGenta);
    }),
  );

  it.effect("records what passed before a row ends, or comes back, by the bells of that time", () =>
    Effect.gen(function* () {
      const { runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${MONDAY} 06:40`);
      const rings = Effect.map(snapshot, (shown) =>
        shown.today.map(({ time, status }) => `${time} ${status}`),
      );
      yield* Effect.gen(function* () {
        yield* goLive(calendarOf([otherBells(`${MONDAY}/${TUESDAY}`, OTHER, "Jam Ramadan")]));
        // The timers stand still, so no look has seen these minutes.
        yield* setWallClock(`${TUESDAY} 06:48`);
        yield* endRow("Jam Ramadan");
        assert.deepStrictEqual(yield* rings, ["06:47 missed", "06:50 coming"]);
        yield* setWallClock(`${TUESDAY} 06:51`);
        yield* undoEnd;
        assert.deepStrictEqual(yield* rings, ["06:47 missed", "06:50 missed"]);
      }).pipe(runGenta);
    }),
  );

  it.effect("shows no waiting change when the clock goes back behind a row that was removed", () =>
    Effect.gen(function* () {
      const { runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${MONDAY} 06:40`);
      yield* Effect.gen(function* () {
        yield* goLive(calendarOf([dayOff(`${MONDAY}/${WEDNESDAY}`, "Cuti")]));
        yield* setWallClock(`${TUESDAY} 06:40`);
        yield* goLive(NO_DATES);
        yield* setWallClock(`${MONDAY} 06:50`);
        assert.deepStrictEqual(yield* live, [`Cuti ${MONDAY} ${MONDAY}`]);
        assert.deepStrictEqual(yield* draft, yield* live);
      }).pipe(runGenta);
    }),
  );

  it.effect("keeps today muted when its day off ends", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      yield* Effect.gen(function* () {
        yield* goLive(calendarOf([dayOff(MONDAY, "Cuti")]));
        yield* run({ _tag: "SetMuted", muted: true });
        yield* TestClock.adjust("2 minutes");
        yield* endRow("Cuti");
        yield* TestClock.adjust("6 minutes");
        const shown = yield* snapshot;
        assert.isTrue(shown.muted);
        assert.deepStrictEqual(
          shown.today.map(({ time, status }) => `${time} ${status}`),
          ["06:50 muted"],
        );
        assert.deepStrictEqual(computer.heard, []);
      }).pipe(runGenta);
    }),
  );

  it.effect("ends only a row that covers today", () =>
    Effect.gen(function* () {
      const { runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${MONDAY} 06:40`);
      yield* Effect.gen(function* () {
        yield* goLive(calendarOf([dayOff(TUESDAY, "Cuti")]));
        assert.strictEqual((yield* Effect.flip(endRow("Cuti")))._tag, "CalendarOutdated");
        assert.strictEqual((yield* Effect.flip(endRow("Lain")))._tag, "CalendarOutdated");
        yield* setWallClock(`${TUESDAY} 23:59`);
        yield* endRow("Cuti");
        // The page still shows the button when midnight takes its meaning away.
        yield* setWallClock(`${WEDNESDAY} 00:00`);
        assert.strictEqual((yield* Effect.flip(undoEnd))._tag, "CalendarOutdated");
      }).pipe(runGenta);
    }),
  );

  it.effect("does not take an end back over other bells that wait for the same dates", () =>
    Effect.gen(function* () {
      const { runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:40`);
      yield* Effect.gen(function* () {
        yield* goLive(calendarOf([otherBells(`${MONDAY}/${THURSDAY}`, OTHER, "Jam Ramadan")]));
        yield* endRow("Jam Ramadan");
        yield* saveCalendar(calendarOf([otherBells(WEDNESDAY, OTHER, "Jam ujian")]));
        const refused = yield* Effect.flip(undoEnd);
        assert(refused._tag === "RowsOverlap");
        assert.sameMembers(
          refused.rows.map(({ name }) => name),
          ["Jam Ramadan", "Jam ujian"],
        );
        assert.deepStrictEqual(yield* live, []);
        assert.lengthOf(yield* draft, 1);
      }).pipe(runGenta);
    }),
  );

  it.effect("shows a later week as the usual one once it has started", () =>
    Effect.gen(function* () {
      const { runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${MONDAY} 06:40`);
      yield* Effect.gen(function* () {
        yield* goLive(calendarOf([], { from: WEDNESDAY, bells: OTHER }));
        const before = yield* snapshot;
        assert.deepStrictEqual(before.live, USUAL);
        assert.strictEqual(before.calendar.live.later?.from, WEDNESDAY);

        yield* setWallClock(`${WEDNESDAY} 06:40`);
        const after = yield* snapshot;
        assert.deepStrictEqual([after.live, after.draft], [OTHER, OTHER]);
        assert.isNull(after.calendar.live.later);

        // An edit of the dates keeps the new week, and an edit of the week replaces it.
        yield* saveCalendar(calendarOf([dayOff(THURSDAY)]));
        yield* run({ _tag: "Publish" });
        assert.deepStrictEqual((yield* snapshot).live, OTHER);
        yield* saveCalendar(calendarOf([], { from: WEDNESDAY, bells: OTHER }));
        yield* run({ _tag: "SaveDraft", week: USUAL });
        yield* run({ _tag: "Publish" });
        assert.deepStrictEqual((yield* snapshot).live, USUAL);
        assert.strictEqual(yield* next, `${WEDNESDAY} 06:45`);
      }).pipe(runGenta);
    }),
  );

  it.effect("keeps the rows that a wrong year hides from the page", () =>
    Effect.gen(function* () {
      const { runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${MONDAY} 06:40`);
      yield* Effect.gen(function* () {
        yield* goLive(calendarOf([dayOff(TUESDAY, "Cuti"), dayOff(THURSDAY, "Libur")]));
        yield* setWallClock("2028-01-18 06:40");
        assert.deepStrictEqual(yield* live, []);
        yield* saveCalendar(calendarOf([dayOff("2028-01-19", "Lama")]));
        yield* setWallClock(`${MONDAY} 06:41`);
        assert.lengthOf(yield* draft, 3);
        yield* setWallClock("2028-01-18 06:42");
        yield* goLive(calendarOf([dayOff("2028-01-20", "Baru")]));
        yield* setWallClock(`${MONDAY} 06:42`);
        assert.lengthOf(yield* live, 3);
        assert.deepStrictEqual(yield* live, yield* draft);
      }).pipe(runGenta);
    }),
  );

  it.effect("keeps a sound that only a row or the later week plays, until its row is over", () =>
    Effect.gen(function* () {
      const { runGenta, makeFile, setWallClock } = yield* makeComputer(JAKARTA, `${MONDAY} 06:40`);
      yield* Effect.gen(function* () {
        const { sounds } = yield* Screen;
        const [one, two] = [SoundFile.make("satu.mp3"), SoundFile.make("dua.mp3")];
        yield* sounds.add(yield* makeFile(one, "satu"));
        yield* sounds.add(yield* makeFile(two, "dua"));
        const row = otherBells(MONDAY, { monday: [bell("06:47", "Satu", one)] });
        const later = { from: TUESDAY, bells: { monday: [bell("06:47", "Dua", two)] } };
        yield* goLive(calendarOf([row], later));
        const refusals = yield* Effect.forEach([one, two], (sound) =>
          Effect.flip(sounds.remove(sound)),
        );
        assert.deepStrictEqual(
          refusals.map(({ _tag }) => _tag),
          ["SoundRefused", "SoundRefused"],
        );
        const added = Effect.map(snapshot, (shown) =>
          shown.sounds.added.map(({ sound, bells, isUsed }) => [sound, bells.live, isUsed]),
        );
        assert.deepStrictEqual(yield* added, [
          [two, 1, true],
          [one, 1, true],
        ]);
        yield* setWallClock(`${TUESDAY} 06:40`);
        yield* sounds.remove(one);
        assert.deepStrictEqual(yield* added, [[two, 1, true]]);
      }).pipe(runGenta);
    }),
  );

  it.effect("rings an installation from before the calendar as it did", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:44`);
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* run({ _tag: "SaveDraft", week: USUAL });
        yield* run({ _tag: "Publish" });
        yield* run({ _tag: "SaveDraft", week: OTHER });
        yield* sql`ALTER TABLE schedule DROP COLUMN calendar`;
        yield* sql`ALTER TABLE engine DROP COLUMN live_calendar`;
        yield* sql`ALTER TABLE engine DROP COLUMN published_calendar`;
        yield* sql`ALTER TABLE engine DROP COLUMN ended_row`;
        yield* sql`DELETE FROM effect_sql_migrations WHERE migration_id = 5`;
      }).pipe(runGenta);
      yield* Effect.gen(function* () {
        const shown = yield* snapshot;
        assert.deepStrictEqual([shown.live, shown.draft], [USUAL, OTHER]);
        assert.deepStrictEqual([shown.calendar.live, shown.calendar.draft], [NO_DATES, NO_DATES]);
        yield* TestClock.adjust("8 minutes");
        assert.deepStrictEqual(computer.heard, [
          `${MONDAY} 06:45 built-in`,
          `${MONDAY} 06:50 built-in`,
        ]);
      }).pipe(runGenta);
    }),
  );

  it.effect("answers the page about its calendar commands", () =>
    Effect.gen(function* () {
      const { runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:40`);
      yield* Effect.gen(function* () {
        const link = yield* makeWindowLink;
        const send = (message: unknown) => link.run(message, Effect.succeed(null));
        const save = (...rows: Calendar["rows"]) =>
          send({ _tag: "SaveCalendar", calendar: calendarOf(rows) });
        const [one, two] = [otherBells(MONDAY, OTHER, "Satu"), otherBells(MONDAY, OTHER, "Dua")];

        const dates = { from: MONDAY, to: MONDAY };
        assert.deepStrictEqual(yield* save(one, two), {
          _tag: "Overlapping",
          rows: [
            { id: "Satu", name: "Satu", ...dates },
            { id: "Dua", name: "Dua", ...dates },
          ],
        });
        assert.deepStrictEqual(yield* save(one), { _tag: "Done" });
        assert.deepStrictEqual(yield* send({ _tag: "EndRow", id: "Satu" }), { _tag: "Outdated" });
        yield* run({ _tag: "Publish" });
        assert.deepStrictEqual(yield* send({ _tag: "EndRow", id: "Satu" }), { _tag: "Done" });
        assert.deepStrictEqual(yield* send({ _tag: "UndoEnd" }), { _tag: "Done" });
        assert.deepStrictEqual(yield* send({ _tag: "UndoEnd" }), { _tag: "Outdated" });

        const wrong = yield* Effect.forEach(
          [
            { rows: [{ ...one, from: TUESDAY }], later: null },
            { rows: [{ ...one, from: "2027-02-30", to: "2027-03-01" }], later: null },
            { rows: [one, one], later: null },
          ],
          (calendar) => Effect.flip(send({ _tag: "SaveCalendar", calendar })),
        );
        assert.deepStrictEqual(
          wrong.map(({ _tag }) => _tag),
          ["SchemaError", "SchemaError", "SchemaError"],
        );

        yield* (yield* SqlClient.SqlClient)`
          CREATE TRIGGER disk_full BEFORE UPDATE OF live_calendar ON engine
          BEGIN SELECT RAISE(FAIL, 'disk full'); END`;
        assert.deepStrictEqual(yield* send({ _tag: "EndRow", id: "Satu" }), {
          _tag: "Failed",
          reason: "not-saved",
        });
        assert.lengthOf(yield* live, 1);
      }).pipe(runGenta);
    }),
  );
});
