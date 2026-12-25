import * as Arr from "effect/Array";
import type * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Order from "effect/Order";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import * as SqlSchema from "effect/sql/SqlSchema";
import * as Struct from "effect/Struct";

import {
  bellsBetween,
  CalendarOutdated,
  type DueBell,
  endRow,
  overlapOf,
  RowsOverlap,
  withHistory,
} from "./calendar.ts";
import { LocalClock } from "./localClock.ts";
import { addDays, addMinutes, dateOf, lastMinuteOf, LocalDate, LocalMinute } from "./localTime.ts";
import {
  Calendar,
  CalendarRow,
  type CalendarRowId,
  RingingCalendar,
  type RingingPlan,
  RingingWeek,
  type ScheduleId,
  toRingingPlan,
  Week,
  type WeekPlan,
} from "./schedule.ts";
import { Schedules } from "./schedules.ts";
import { Problem, Sound, Volume } from "./soundPlayer.ts";

const HISTORY_DAYS = 31;
/** A long shutdown can hide the next bell. Behind a year, nobody waits for it any more. */
const LOOK_AHEAD_DAYS = 366;

const RingState = Schema.Literals([
  "waiting",
  "withdrawn",
  "ringing",
  "rang",
  "interrupted",
  "failed",
  "muted",
]);
type RingState = typeof RingState.Type;

const Ring = Schema.Struct({
  id: Schema.Int,
  minute: LocalMinute,
  name: Schema.NonEmptyString,
  sound: Sound,
  state: RingState,
  problem: Schema.NullOr(Problem),
});
export type Ring = typeof Ring.Type;

const WeekJson = Schema.fromJsonString(Week);
const encodeWeek = Schema.encodeEffect(WeekJson);
const CalendarJson = Schema.fromJsonString(Calendar);
const encodeCalendar = Schema.encodeEffect(CalendarJson);
const RingingCalendarJson = Schema.fromJsonString(RingingCalendar);
const encodeRingingCalendar = Schema.encodeEffect(RingingCalendarJson);
const EndedRow = Schema.NullOr(Schema.fromJsonString(CalendarRow));
const encodeEndedRow = Schema.encodeEffect(EndedRow);

const EngineRow = Schema.Struct({
  /** The week that rings. A publish works out which sound each bell plays. */
  live_week: Schema.fromJsonString(RingingWeek),
  /** The live week as the user edited it. The engine never rings by it. */
  published_week: WeekJson,
  usual_sound: Sound,
  /** The calendar that rings, and the same as the user edited it. */
  live_calendar: RingingCalendarJson,
  published_calendar: CalendarJson,
  /** The row that somebody ended early, as it was before. A publish forgets it. */
  ended_row: EndedRow,
  /** The last minute that has been caught up. It is `null` until the first look. */
  position: Schema.NullOr(LocalMinute),
  /** The position before the clock jumped by more than `HISTORY_DAYS`. */
  return_to: Schema.NullOr(LocalMinute),
  volume: Volume,
  /** The date on which no bell of the live plan makes a sound. */
  muted_on: Schema.NullOr(LocalDate),
});
type EngineRow = typeof EngineRow.Type;

type RingStatus = Exclude<RingState, "withdrawn"> | "missed";

const statusOf = ({ state, minute }: Ring, now: LocalMinute): RingStatus =>
  state === "withdrawn" || (state === "waiting" && minute < now) ? "missed" : state;

export type Day = {
  readonly rings: ReadonlyArray<Omit<Ring, "state"> & { readonly status: RingStatus }>;
  /** The bells that are not in the record yet. Only today has any. */
  readonly coming: ReadonlyArray<DueBell>;
};

/** A bell of the minute rang, tried to ring, or was muted. The minute never rings again. */
const isOver = (rings: ReadonlyArray<Ring>) =>
  rings.some(({ state }) => state !== "waiting" && state !== "withdrawn");

/** What the screen shows about the bells, at one reading of the clock. */
type Overview = {
  readonly minute: LocalMinute;
  readonly today: Day;
  /** The first bell of the next 366 days that has not had its minute and is not muted. */
  readonly next: Pick<DueBell, "minute" | "name"> | null;
  readonly live: WeekPlan;
  /** The row that `undoEnd` can bring back. */
  readonly ended: CalendarRow | null;
  readonly muted: boolean;
  readonly volume: Volume;
};

/** The live plan as the user edited it. */
const planOf = (engine: EngineRow): WeekPlan => ({
  week: engine.published_week,
  usualSound: engine.usual_sound,
  calendar: engine.published_calendar,
});

/** The live plan as it rings. */
const ringingPlanOf = ({ live_week, live_calendar }: EngineRow): RingingPlan => ({
  week: live_week,
  calendar: live_calendar,
});

/** Nothing comes back when the dates of the row are over. */
const endedAt = ({ ended_row }: EngineRow, now: LocalMinute) =>
  ended_row !== null && dateOf(now) <= ended_row.to ? ended_row : null;

const earliest = Order.min<LocalMinute>(Order.String);
const latest = Order.max<LocalMinute>(Order.String);

/**
 * The loop may be behind the clock. A bell that it could not record yet is still to come, or no list
 * would show it.
 */
const reachedBy = ({ position }: EngineRow, now: LocalMinute) =>
  position === null ? now : earliest(position, now);

/**
 * The screen mutes only today. So a mute for a later date means that the clock was wrong then or is
 * wrong now, and it would silence that whole day without a sign.
 */
const muteAt = ({ muted_on }: EngineRow, now: LocalMinute) =>
  muted_on !== null && muted_on <= dateOf(now) ? muted_on : null;

const shiftDays = (minute: LocalMinute, days: number) => addMinutes(minute, days * 24 * 60);

export type RecordError = SqlError.SqlError | Schema.SchemaError;

/** What rings, what rang, and what was missed. */
export class RingRecord extends Context.Service<
  RingRecord,
  {
    /** The last minute that the run of Genta before this one saw. `null` on the first run. */
    readonly reachedBefore: LocalMinute | null;
    /** Records every bell that the clock has reached since the last call. */
    readonly catchUp: Effect.Effect<
      {
        readonly minute: LocalMinute;
        readonly waiting: ReadonlyArray<Ring>;
        /** The next minute has a bell that makes a sound, as far as Genta knows now. */
        readonly bellNextMinute: boolean;
      },
      RecordError
    >;
    readonly waiting: (minute: LocalMinute) => Effect.Effect<ReadonlyArray<Ring>, RecordError>;
    /** Says why a waiting ring has not rung yet. */
    readonly note: (ring: Ring, problem: Problem) => Effect.Effect<void, SqlError.SqlError>;
    /** Closes a waiting ring that came due at volume 0. Nobody can claim it after that. */
    readonly mute: (ring: Ring) => Effect.Effect<void, SqlError.SqlError>;
    /** Succeeds with `true` for one caller only. The sound may start only after that. */
    readonly claim: (
      ring: Ring,
      problem: Problem | null,
    ) => Effect.Effect<boolean, SqlError.SqlError>;
    readonly settle: (
      ring: Ring,
      state: "rang" | "interrupted" | "failed",
    ) => Effect.Effect<void, SqlError.SqlError>;
    /** Closes the rings that a crash or a failed write left as `ringing`. */
    readonly interruptRinging: Effect.Effect<void, SqlError.SqlError>;
    /** Makes the schedule, its usual sound, and its calendar live from the next minute on. */
    readonly publish: (
      id: ScheduleId,
    ) => Effect.Effect<void, RecordError | Cause.NoSuchElementError>;
    /**
     * Ends a row of the live calendar that covers today, from the next minute on. A draft that has
     * the row loses the same dates, or the next publish would bring them back.
     */
    readonly endRow: (
      draft: ScheduleId,
      id: CalendarRowId,
    ) => Effect.Effect<void, RecordError | CalendarOutdated>;
    /** Brings back the row that `endRow` ended last, here and in the draft. */
    readonly undoEnd: (
      draft: ScheduleId,
    ) => Effect.Effect<void, RecordError | CalendarOutdated | RowsOverlap>;
    /** Mutes the bells of today that have not been claimed, or lets the later ones ring again. */
    readonly setMuted: (muted: boolean) => Effect.Effect<void, RecordError>;
    /** Every sound that starts from now on plays at it. At 0, a bell that comes due is muted. */
    readonly volume: Effect.Effect<Volume, RecordError>;
    readonly setVolume: (volume: Volume) => Effect.Effect<void, SqlError.SqlError>;
    /** What the last publish made live, as the user edited it. */
    readonly live: Effect.Effect<WeekPlan, RecordError>;
    /** It never writes. */
    readonly overview: Effect.Effect<Overview, RecordError>;
    readonly day: (date: LocalDate) => Effect.Effect<Day, RecordError>;
  }
>()("genta/bells/RingRecord") {
  static readonly layer = Layer.effect(
    RingRecord,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const clock = yield* LocalClock;
      const schedules = yield* Schedules;

      const readEngine = SqlSchema.findOne({
        Request: Schema.Void,
        Result: EngineRow,
        execute: () => sql`SELECT * FROM engine`,
      })().pipe(Effect.catchTags({ NoSuchElementError: Effect.die }));

      // Read here, because the first look moves the position.
      const { position: reachedBefore } = yield* readEngine;

      const ringsOf = SqlSchema.findAll({
        Request: LocalDate,
        Result: Ring,
        execute: (date) =>
          sql`SELECT * FROM ring WHERE minute BETWEEN ${`${date} 00:00`} AND ${`${date} 23:59`} ORDER BY minute, place, id`,
      });

      const waiting = SqlSchema.findAll({
        Request: LocalMinute,
        Result: Ring,
        execute: (minute) =>
          sql`SELECT * FROM ring WHERE minute = ${minute} AND state = 'waiting' ORDER BY place, id`,
      });

      const ringsBetween = SqlSchema.findAll({
        Request: Schema.Struct({ after: LocalMinute, until: LocalMinute }),
        Result: Ring,
        execute: ({ after, until }) =>
          sql`SELECT * FROM ring WHERE minute > ${after} AND minute <= ${until}`,
      });

      /** The minutes ahead that never ring again. Only a clock that was wrong leaves any. */
      const minutesOver = SqlSchema.findAll({
        Request: Schema.Struct({ after: LocalMinute, until: LocalMinute }),
        Result: Schema.Struct({ minute: LocalMinute }),
        execute: ({ after, until }) =>
          sql`SELECT DISTINCT minute FROM ring WHERE minute > ${after} AND minute <= ${until} AND state NOT IN ('waiting', 'withdrawn')`,
      });

      const recordBells = Effect.fnUntraced(function* (
        bells: ReadonlyArray<DueBell>,
        recorded: ReadonlyArray<Ring>,
        now: LocalMinute,
        mutedOn: LocalDate | null,
      ) {
        const ringsByMinute = Arr.groupBy(recorded, (ring) => ring.minute);
        for (const together of Object.values(Arr.groupBy(bells, (bell) => bell.minute))) {
          const [{ minute }] = together;
          const unmatched = [...(ringsByMinute[minute] ?? [])];
          const minuteIsOver = isOver(unmatched);
          const due = dateOf(minute) === mutedOn ? "muted" : "waiting";
          if (!minuteIsOver && unmatched.some(({ state }) => state === "waiting")) continue;

          for (const [place, bell] of together.entries()) {
            const index = unmatched.findIndex(
              ({ name, sound }) => name === bell.name && sound === bell.sound,
            );
            // Two bells of a minute can be equal, so a ring that has its bell leaves the list.
            const [ring] = index === -1 ? [] : unmatched.splice(index, 1);
            if (ring === undefined) {
              // A minute that rang under a wrong date does not ring again, not even with a new bell.
              const state = minuteIsOver ? "withdrawn" : due;
              yield* sql`INSERT INTO ring ${sql.insert({ ...bell, place, state })}`;
            } else if (!minuteIsOver) {
              // This minute has its chance again. A ring in the past was missed before, and stays
              // so on a muted day too. Its problem is still the only known reason.
              const { state, problem } =
                minute === now
                  ? { state: due, problem: null }
                  : { state: "waiting", problem: ring.problem };
              yield* sql`UPDATE ring SET state = ${state}, place = ${place}, problem = ${problem} WHERE id = ${ring.id}`;
            }
          }
        }
      });

      // The clock is read inside the transaction. A reading from before it could be older than the
      // position that a publish has just saved, and would look like a clock that was set back.
      const catchUp = Effect.gen(function* () {
        const now = yield* clock.minute;
        const engine = yield* readEngine;
        const { position, return_to: setAside, volume } = engine;
        const plan = ringingPlanOf(engine);
        const mutedOn = muteAt(engine, now);

        if (now !== position) {
          const wasSetBack = position !== null && now < position;
          if (wasSetBack) {
            yield* sql`UPDATE ring SET state = 'withdrawn' WHERE minute >= ${now} AND state = 'waiting'`;
          }

          // An empty battery or a wrong year moves the clock this far, and a correction moves it back.
          const jumpedFar =
            position !== null &&
            (now < shiftDays(position, -HISTORY_DAYS) || shiftDays(position, HISTORY_DAYS) < now);
          // A wrong date is often corrected in shorter steps, or after the true date moved on. So a
          // clock that is set back returns by a short jump too, when it lands near that position.
          const hasReturned =
            position !== null &&
            setAside !== null &&
            setAside <= shiftDays(now, HISTORY_DAYS) &&
            (wasSetBack
              ? jumpedFar || (setAside < position && now <= shiftDays(setAside, HISTORY_DAYS))
              : jumpedFar && position < setAside);

          const last = hasReturned ? setAside : position;
          const previous = addMinutes(now, -1);
          const repeatsMinute = last === null || wasSetBack || now < last;
          const after = latest(
            repeatsMinute ? earliest(last ?? previous, previous) : last,
            shiftDays(now, -HISTORY_DAYS),
          );
          yield* recordBells(
            [...bellsBetween(plan, after, now)],
            yield* ringsBetween({ after, until: now }),
            now,
            mutedOn,
          );

          const returnTo = hasReturned ? null : jumpedFar ? position : setAside;
          yield* sql`UPDATE engine SET position = ${now}, return_to = ${returnTo}, muted_on = ${mutedOn}`;
        }

        return {
          minute: now,
          waiting: yield* waiting(now),
          bellNextMinute:
            volume > 0 &&
            bellsBetween(plan, now, addMinutes(now, 1)).some(
              ({ minute }) => dateOf(minute) !== mutedOn,
            ),
        };
      }).pipe(sql.withTransaction);

      const dayAt = Effect.fnUntraced(function* (
        date: LocalDate,
        now: LocalMinute,
        engine: EngineRow,
      ) {
        const reached = reachedBy(engine, now);
        const rings = (yield* ringsOf(date)).filter(
          ({ state, minute }) => state !== "withdrawn" || minute <= reached,
        );
        // A minute that rang under a wrong date does not ring again.
        const recorded = new Set(Arr.map(rings, ({ minute }) => minute));
        const yesterdayEnd = lastMinuteOf(addDays(date, -1));
        return {
          rings: Arr.map(rings, (ring) => ({
            ...Struct.omit(ring, ["state"]),
            status: statusOf(ring, now),
          })),
          coming:
            date === dateOf(now)
              ? [
                  ...bellsBetween(
                    ringingPlanOf(engine),
                    latest(reached, yesterdayEnd),
                    lastMinuteOf(date),
                  ),
                ].filter(({ minute }) => !recorded.has(minute))
              : [],
        };
      });

      /** The one place that changes what rings. Only a catch-up may come before it. */
      const makeLive = Effect.fnUntraced(function* (plan: WeekPlan, ended: CalendarRow | null) {
        const ringing = toRingingPlan(plan);
        yield* sql`UPDATE engine SET ${sql.update({
          live_week: yield* encodeWeek(ringing.week),
          published_week: yield* encodeWeek(plan.week),
          usual_sound: plan.usualSound,
          live_calendar: yield* encodeRingingCalendar(ringing.calendar),
          published_calendar: yield* encodeCalendar(plan.calendar),
          ended_row: yield* encodeEndedRow(ended),
        })}`;
      });

      /** Changes the live rows, and those of the draft when somebody has saved one. */
      const changeRows = Effect.fnUntraced(function* (
        draft: ScheduleId,
        ended: CalendarRow | null,
        change: (rows: Calendar["rows"]) => Calendar["rows"],
      ) {
        const live = planOf(yield* readEngine);
        const rows = change(live.calendar.rows);
        yield* makeLive({ ...live, calendar: { ...live.calendar, rows } }, ended);
        const saved = yield* schedules
          .weekPlan(draft)
          .pipe(Effect.catchTags({ NoSuchElementError: () => Effect.succeed(null) }));
        if (saved === null) return rows;
        const drafted = change(saved.calendar.rows);
        yield* schedules.saveCalendar(draft, { ...saved.calendar, rows: drafted });
        return drafted;
      });

      return RingRecord.of({
        reachedBefore,
        catchUp,
        waiting,

        // A problem that is already there is not written again, so a bell that waits a whole minute
        // for a speaker costs one write and not thirty.
        note: (ring, problem) =>
          sql`UPDATE ring SET problem = ${problem} WHERE id = ${ring.id} AND state = 'waiting' AND problem IS NOT ${problem}`,

        mute: (ring) =>
          sql`UPDATE ring SET state = 'muted', problem = NULL WHERE id = ${ring.id} AND state = 'waiting'`,

        claim: (ring, problem) =>
          Effect.map(
            sql`UPDATE ring SET state = 'ringing', problem = ${problem} WHERE id = ${ring.id} AND state = 'waiting' RETURNING id`,
            (claimed) => claimed.length === 1,
          ),

        settle: (ring, state) =>
          state === "failed"
            ? sql`UPDATE ring SET state = 'failed', problem = 'player-failed' WHERE id = ${ring.id} AND state = 'ringing'`
            : sql`UPDATE ring SET state = ${state} WHERE id = ${ring.id} AND state = 'ringing'`,

        interruptRinging: sql`UPDATE ring SET state = 'interrupted' WHERE state = 'ringing'`,

        publish: Effect.fn("RingRecord.publish")(function* (id) {
          const { minute } = yield* catchUp;
          const plan = yield* schedules.weekPlan(id);
          const live = planOf(yield* readEngine);
          const calendar = withHistory(plan.calendar, live.calendar, dateOf(minute));
          yield* makeLive({ ...plan, calendar }, null);
          // After a clock that is set back, the history would otherwise look like a waiting change.
          yield* schedules.saveCalendar(id, calendar);
        }, sql.withTransaction),

        endRow: Effect.fn("RingRecord.endRow")(function* (draft, id) {
          const today = dateOf((yield* catchUp).minute);
          const { calendar } = planOf(yield* readEngine);
          const row = calendar.rows.find((each) => each.id === id);
          if (row === undefined || today < row.from || row.to < today) {
            return yield* new CalendarOutdated();
          }
          return yield* changeRows(draft, row, (rows) => endRow(rows, id, today));
        }, sql.withTransaction),

        undoEnd: Effect.fn("RingRecord.undoEnd")(function* (draft) {
          const { minute } = yield* catchUp;
          const ended = endedAt(yield* readEngine, minute);
          if (ended === null) return yield* new CalendarOutdated();
          const rows = yield* changeRows(draft, null, (before) => [
            ended,
            ...before.filter(({ id }) => id !== ended.id),
          ]);
          // The draft may have other bells for these dates by now.
          const overlap = overlapOf(rows.filter(({ to }) => dateOf(minute) <= to));
          return overlap === null ? undefined : yield* new RowsOverlap({ rows: overlap });
        }, sql.withTransaction),

        // Like a publish, it first records the bells that passed before it.
        setMuted: Effect.fn("RingRecord.setMuted")(function* (muted) {
          const { minute } = yield* catchUp;
          if (muted) {
            yield* sql`UPDATE ring SET state = 'muted', problem = NULL WHERE minute = ${minute} AND state = 'waiting'`;
          }
          yield* sql`UPDATE engine SET muted_on = ${muted ? dateOf(minute) : null}`;
        }, sql.withTransaction),

        volume: Effect.map(readEngine, ({ volume }) => volume),
        setVolume: (volume) => sql`UPDATE engine SET volume = ${volume}`,

        live: Effect.map(readEngine, planOf),

        overview: Effect.gen(function* () {
          const now = yield* clock.minute;
          const engine = yield* readEngine;
          const date = dateOf(now);
          const mutedOn = muteAt(engine, now);
          const today = yield* dayAt(date, now, engine);

          // The bells of this minute are in the record, unless the loop is behind the clock.
          const after = latest(reachedBy(engine, now), addMinutes(now, -1));
          const until = lastMinuteOf(addDays(date, LOOK_AHEAD_DAYS));
          const rungAhead = yield* minutesOver({ after, until });
          const over = new Set(Arr.map(rungAhead, ({ minute }) => minute));
          const next =
            today.rings.find(({ status }) => status === "waiting") ??
            bellsBetween(ringingPlanOf(engine), after, until).find(
              ({ minute }) => dateOf(minute) !== mutedOn && !over.has(minute),
            );
          return {
            minute: now,
            today,
            next: next ?? null,
            live: planOf(engine),
            ended: endedAt(engine, now),
            muted: mutedOn === date,
            volume: engine.volume,
          };
        }).pipe(sql.withTransaction),

        day: Effect.fn("RingRecord.day")(function* (date) {
          return yield* dayAt(date, yield* clock.minute, yield* readEngine);
        }, sql.withTransaction),
      });
    }),
  );
}
