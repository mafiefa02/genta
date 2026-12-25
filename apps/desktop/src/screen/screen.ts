import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Order from "effect/Order";
import type * as PlatformError from "effect/PlatformError";
import * as SqlClient from "effect/sql/SqlClient";

import { BellEngine } from "../bells/bellEngine.ts";
import {
  type CalendarOutdated,
  changeToday,
  kindOfDay,
  overlapOf,
  planFrom,
  RowsOverlap,
  toRowName,
  withHistory,
} from "../bells/calendar.ts";
import { LocalClock } from "../bells/localClock.ts";
import { addDays, dateOf, type LocalDate, timeOf } from "../bells/localTime.ts";
import { type Day, type RecordError, RingRecord } from "../bells/ringRecord.ts";
import {
  type Calendar,
  type CalendarRowId,
  ScheduleId,
  toRingingPlan,
  type WeekPlan,
} from "../bells/schedule.ts";
import { Schedules } from "../bells/schedules.ts";
import { type PlayerError, PROBLEMS, type Sound, type SoundFile } from "../bells/soundPlayer.ts";
import { SoundFolder } from "../sound/soundFolder.ts";
import { Command, CommandFailed, type Snapshot, SoundRefused } from "./contract.ts";

const DRAFT = ScheduleId.make("draft");

const explain = (error: PlayerError | RecordError | PlatformError.PlatformError) =>
  new CommandFailed({
    reason:
      error._tag === "SqlError" || error._tag === "SchemaError" || error._tag === "PlatformError"
        ? "not-saved"
        : PROBLEMS[error._tag],
    cause: error,
  });

const explainSound = (error: Parameters<typeof explain>[0] | SoundRefused) =>
  error._tag === "SoundRefused" ? error : explain(error);

/** Genta changed nothing, although nothing is broken. */
type CalendarRefused = CalendarOutdated | RowsOverlap;

const explainDates = (error: RecordError | CalendarRefused) =>
  error._tag === "CalendarOutdated" || error._tag === "RowsOverlap" ? error : explain(error);

/** A ring of the record as a bell of today. */
export const bellOf = ({ minute, name, status, problem }: Day["rings"][number]) => ({
  time: timeOf(minute),
  name,
  status: status === "waiting" ? ("coming" as const) : status,
  problem,
});

/** How many bells play each sound. The usual sound is always in it, even when every bell differs. */
const usesOf = (plan: WeekPlan) => {
  const uses = new Map<SoundFile, number>();
  if (plan.usualSound !== null) uses.set(plan.usualSound, 0);
  const { week, calendar } = toRingingPlan(plan);
  const weeks = [week, calendar.later?.week, ...calendar.rows.map(({ bells }) => bells)];
  for (const { sound } of weeks.flatMap((each) => (each ? Object.values(each).flat() : []))) {
    if (sound !== null) uses.set(sound, (uses.get(sound) ?? 0) + 1);
  }
  return uses;
};

type Plans = { readonly live: WeekPlan; readonly draft: WeekPlan };

const describeSounds = ({ live, draft }: Plans, present: ReadonlyArray<SoundFile>) => {
  const uses = { live: usesOf(live), draft: usesOf(draft) };
  const names = new Set([...present, ...uses.live.keys(), ...uses.draft.keys()]);
  return [...names].toSorted().map((sound) => ({
    sound,
    isMissing: !present.includes(sound),
    bells: { live: uses.live.get(sound) ?? 0, draft: uses.draft.get(sound) ?? 0 },
    isUsed: uses.live.has(sound) || uses.draft.has(sound),
  }));
};

const hasBells = (week: WeekPlan["week"]) => Object.values(week).some((bells) => bells.length > 0);

/** What the screen shows, and what it can ask Genta to do. It knows no window. */
export class Screen extends Context.Service<
  Screen,
  {
    /** It is cheap, and it never writes, so a window can ask for it every second. */
    readonly snapshot: Effect.Effect<Snapshot, RecordError>;
    /** Ends when the next snapshot shows the change. */
    readonly run: (command: Command) => Effect.Effect<void, CommandFailed>;
    /** What a `SoundCommand` can ask for. */
    readonly sounds: {
      /** Saves the usual sound in the draft. */
      readonly chooseUsual: (sound: Sound) => Effect.Effect<void, CommandFailed>;
      /** Takes a copy of the file, and gives the name that the copy has in Genta. */
      readonly add: (file: string) => Effect.Effect<SoundFile, CommandFailed | SoundRefused>;
      readonly remove: (sound: SoundFile) => Effect.Effect<void, CommandFailed | SoundRefused>;
      readonly hear: (sound: Sound) => Effect.Effect<void, CommandFailed>;
      readonly stopHearing: Effect.Effect<void>;
    };
    /** What a `CalendarCommand` can ask for. */
    readonly calendar: {
      /** Saves the rows and the later start in the draft. */
      readonly save: (calendar: Calendar) => Effect.Effect<void, CommandFailed | CalendarRefused>;
      readonly endRow: (id: CalendarRowId) => Effect.Effect<void, CommandFailed | CalendarRefused>;
      readonly undoEnd: Effect.Effect<void, CommandFailed | CalendarRefused>;
    };
  }
>()("genta/screen/Screen") {
  static readonly layer = Layer.effect(
    Screen,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const clock = yield* LocalClock;
      const engine = yield* BellEngine;
      const record = yield* RingRecord;
      const schedules = yield* Schedules;
      const folder = yield* SoundFolder;

      // Until the user saves a draft, there is nothing that differs from the live plan.
      const draftOver = (live: WeekPlan) =>
        Effect.catchTags(schedules.weekPlan(DRAFT), {
          NoSuchElementError: () => Effect.succeed(live),
        });

      const readAtOnce = <A, E, R>(read: Effect.Effect<A, E, R>) =>
        read.pipe(
          sql.withTransaction,
          // The usual transaction of the database asks for the right to write.
          Effect.provideService(SqlClient.BeginTransaction, "BEGIN"),
        );

      const readSaved = Effect.gen(function* () {
        const overview = yield* record.overview;
        const date = dateOf(overview.minute);
        const [live, draft] = [overview.live, yield* draftOver(overview.live)];
        return { ...overview, live: planFrom(live, date), draft: planFrom(draft, date) };
      }).pipe(readAtOnce);

      const snapshot = Effect.gen(function* () {
        const { minute, today, next, live, draft, muted, volume, ended } = yield* readSaved;
        const date = dateOf(minute);
        const withSound = <A>(bell: A, sound: Sound) =>
          sound === live.usualSound ? bell : { ...bell, otherSound: sound };
        const bells = [
          ...today.rings.map((ring) => withSound(bellOf(ring), ring.sound)),
          ...today.coming.map(({ minute: due, name, sound }) =>
            withSound({ time: timeOf(due), name, status: "coming" as const, problem: null }, sound),
          ),
        ];
        return {
          minute,
          // A minute that rang under a wrong clock can be later than a bell that is still to come.
          today: Arr.sortWith(bells, ({ time }) => time, Order.String),
          next: next && { minute: next.minute, name: next.name },
          live: live.week,
          draft: draft.week,
          sounding: yield* engine.sounding,
          muted,
          volume,
          speaker: yield* engine.speaker,
          health: yield* engine.health,
          sounds: {
            usual: { live: live.usualSound, draft: draft.usualSound },
            added: describeSounds({ live, draft }, yield* folder.sounds),
            heard: yield* engine.heard,
          },
          calendar: {
            live: live.calendar,
            draft: draft.calendar,
            today: kindOfDay(live, date),
            tomorrow: kindOfDay(live, addDays(date, 1)),
            ifPublished: changeToday(live, draft, {
              minute,
              over: new Set(today.rings.map((ring) => ring.minute)),
            }),
            ended: ended && toRowName(ended),
          },
        };
      });

      const discardDraft = Effect.flatMap(record.live, (live) =>
        schedules.saveWeekPlan(DRAFT, live),
      ).pipe(sql.withTransaction);

      /** Changes one part of the draft and keeps the others. */
      const editDraft = Effect.fnUntraced(function* (
        change: (draft: WeekPlan, today: LocalDate) => WeekPlan,
      ) {
        const today = dateOf(yield* clock.minute);
        const draft = yield* draftOver(yield* record.live);
        yield* schedules.saveWeekPlan(DRAFT, change(draft, today));
      }, sql.withTransaction);

      /** An old start would hide the new week behind the week that it brought. */
      const saveWeek = (week: WeekPlan["week"]) =>
        editDraft((draft, today) => {
          const { later } = planFrom(draft, today).calendar;
          return { ...draft, week, calendar: { ...draft.calendar, later } };
        });

      const saveCalendar = Effect.fn("Screen.calendar.save")(function* (calendar: Calendar) {
        const rows = calendar.rows.map((row) =>
          row.bells === null || hasBells(row.bells) ? row : { ...row, bells: null },
        );
        const overlap = overlapOf(rows);
        if (overlap !== null) return yield* new RowsOverlap({ rows: overlap });
        return yield* editDraft((draft, today) => {
          // The page never saw them, so it cannot send them back.
          const over = draft.calendar.rows.filter(({ to }) => to < today);
          return {
            ...draft,
            // The start that brought this week may be gone from the new calendar.
            week: planFrom(draft, today).week,
            calendar: withHistory({ ...calendar, rows }, { rows: over, later: null }, today),
          };
        });
      }, Effect.mapError(explainDates));

      const run = Effect.fn("Screen.run")((command: Command) =>
        Command.match(command, {
          SaveDraft: ({ week }) => saveWeek(week),
          DiscardDraft: () => discardDraft,
          Publish: () =>
            Effect.catchTags(record.publish(DRAFT), {
              // Without a saved draft, the live plan is what the screen shows as the draft.
              NoSuchElementError: () => Effect.void,
            }),
          RingNow: () => engine.ringNow,
          Stop: () => engine.stop,
          SetMuted: ({ muted }) => engine.setMuted(muted),
          SetVolume: ({ volume }) => record.setVolume(volume),
        }).pipe(Effect.mapError(explain)),
      );

      const describeNow = Effect.gen(function* () {
        const today = dateOf(yield* clock.minute);
        const live = yield* record.live;
        const draft = yield* draftOver(live);
        const plans = { live: planFrom(live, today), draft: planFrom(draft, today) };
        return describeSounds(plans, yield* folder.sounds);
      }).pipe(readAtOnce);

      const remove = Effect.fn("Screen.sounds.remove")(function* (sound: SoundFile) {
        // The file goes outside of the transaction, because a disk that hangs would hold the bells.
        const isUsed = (yield* describeNow).some((each) => each.sound === sound && each.isUsed);
        if (isUsed) return yield* new SoundRefused({ why: "in-use" });
        if ((yield* engine.heard)?.sound === sound) yield* engine.stopHearing;
        return yield* folder.remove(sound);
      }, Effect.mapError(explainSound));

      const add = Effect.fn("Screen.sounds.add")(function* (file: string) {
        const lost = (yield* describeNow).filter(({ isMissing }) => isMissing);
        return yield* folder.bringIn({
          file,
          lost: lost.map(({ sound }) => sound),
          check: (copy) =>
            Effect.catchTags(engine.check(copy), {
              SoundUnplayable: () => Effect.fail(new SoundRefused({ why: "unplayable" })),
            }),
        });
      }, Effect.mapError(explainSound));

      return Screen.of({
        snapshot,
        run,
        sounds: {
          chooseUsual: (sound) =>
            Effect.mapError(
              editDraft((draft) => ({ ...draft, usualSound: sound })),
              explain,
            ),
          add,
          remove,
          hear: (sound) => Effect.mapError(engine.hear(sound), explain),
          stopHearing: engine.stopHearing,
        },
        calendar: {
          save: saveCalendar,
          endRow: (id) => Effect.mapError(record.endRow(DRAFT, id), explainDates),
          undoEnd: Effect.mapError(record.undoEnd(DRAFT), explainDates),
        },
      });
    }),
  );
}
