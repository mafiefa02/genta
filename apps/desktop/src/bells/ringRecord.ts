import * as Arr from "effect/Array";
import type * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Order from "effect/Order";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";
import * as SqlSchema from "effect/sql/SqlSchema";
import * as Struct from "effect/Struct";

import { LocalClock } from "./localClock.ts";
import {
  addDays,
  addMinutes,
  dateOf,
  LocalDate,
  LocalMinute,
  LocalTime,
  toMinute,
  weekdayOf,
} from "./localTime.ts";
import { type Bell, type ScheduleId, Week } from "./schedule.ts";
import { Schedules } from "./schedules.ts";
import { Sound } from "./soundPlayer.ts";

const HISTORY_DAYS = 31;
const LAST_TIME = LocalTime.make("23:59");

const Problem = Schema.Literals(["no-speaker", "sound-unplayable", "player-failed"]);
export type Problem = typeof Problem.Type;

const RingState = Schema.Literals(["waiting", "ringing", "rang", "interrupted", "failed"]);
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

const EngineRow = Schema.Struct({
  live_week: WeekJson,
  /** The last minute that has been caught up. It is `null` until the first look. */
  position: Schema.NullOr(LocalMinute),
  /** The position before the clock went back by more than `HISTORY_DAYS`. */
  return_to: Schema.NullOr(LocalMinute),
});

type ComingBell = Pick<Bell, "name" | "sound"> & { readonly minute: LocalMinute };

type RingStatus = RingState | "missed";

const statusOf = ({ state, minute }: Ring, now: LocalMinute): RingStatus =>
  state === "waiting" && minute < now ? "missed" : state;

export type Day = {
  readonly rings: ReadonlyArray<Omit<Ring, "state"> & { readonly status: RingStatus }>;
  /** The bells that are not in the record yet. Only today has any. */
  readonly coming: ReadonlyArray<ComingBell>;
};

/** The bells of the week in the minutes after `after`, up to and including `until`. */
const bellsBetween = (week: Week, after: LocalMinute, until: LocalMinute) => {
  const found: Array<ComingBell> = [];
  for (let date = dateOf(after); date <= dateOf(until); date = addDays(date, 1)) {
    for (const { time, name, sound } of week[weekdayOf(date)]) {
      const minute = toMinute(date, time);
      if (after < minute && minute <= until) found.push({ minute, name, sound });
    }
  }
  return Arr.sortWith(found, (bell) => bell.minute, Order.String);
};

const shiftDays = (minute: LocalMinute, days: number) => addMinutes(minute, days * 24 * 60);

export type RecordError = SqlError | Schema.SchemaError;

/** What rings, what rang, and what was missed. */
export class RingRecord extends Context.Service<
  RingRecord,
  {
    /** Records every bell that the clock has reached since the last call. */
    readonly catchUp: Effect.Effect<
      {
        readonly minute: LocalMinute;
        readonly waiting: ReadonlyArray<Ring>;
        readonly bellNextMinute: boolean;
      },
      RecordError
    >;
    readonly waiting: (minute: LocalMinute) => Effect.Effect<ReadonlyArray<Ring>, RecordError>;
    /** Says why a waiting ring has not rung yet. */
    readonly note: (ring: Ring, problem: Problem) => Effect.Effect<void, SqlError>;
    /** Succeeds with `true` for one caller only. The sound may start only after that. */
    readonly claim: (ring: Ring, problem: Problem | null) => Effect.Effect<boolean, SqlError>;
    readonly settle: (
      ring: Ring,
      state: "rang" | "interrupted" | "failed",
    ) => Effect.Effect<void, SqlError>;
    /** Closes the rings that a crash or a failed write left as `ringing`. */
    readonly interruptRinging: Effect.Effect<void, SqlError>;
    /** Makes the schedule live from the next minute on. */
    readonly publish: (
      id: ScheduleId,
    ) => Effect.Effect<void, RecordError | Cause.NoSuchElementError>;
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
        execute: () => sql`SELECT live_week, position, return_to FROM engine`,
      })().pipe(Effect.catchTags({ NoSuchElementError: Effect.die }));

      const ringsOf = SqlSchema.findAll({
        Request: LocalDate,
        Result: Ring,
        execute: (date) =>
          sql`SELECT * FROM ring WHERE minute BETWEEN ${`${date} 00:00`} AND ${`${date} 23:59`} ORDER BY minute, id`,
      });

      const waiting = SqlSchema.findAll({
        Request: LocalMinute,
        Result: Ring,
        execute: (minute) =>
          sql`SELECT * FROM ring WHERE minute = ${minute} AND state = 'waiting' ORDER BY id`,
      });

      const minutesWithRings = SqlSchema.findAll({
        Request: Schema.Struct({ after: LocalMinute, until: LocalMinute }),
        Result: Schema.Struct({ minute: LocalMinute }),
        execute: ({ after, until }) =>
          sql`SELECT DISTINCT minute FROM ring WHERE minute > ${after} AND minute <= ${until}`,
      });

      // The clock is read inside the transaction. A reading from before it could be older than the
      // position that a publish has just saved, and would look like a clock that was set back.
      const catchUp = Effect.gen(function* () {
        const now = yield* clock.minute;
        const engine = yield* readEngine;
        const { live_week: week } = engine;

        const hasReturned =
          engine.return_to !== null && shiftDays(engine.return_to, -HISTORY_DAYS) <= now;
        const last = hasReturned ? engine.return_to : engine.position;
        // A computer with an empty battery starts years in the past. Its record is still true, so
        // it stays as it is until the clock returns.
        const hasLeft = last !== null && now < shiftDays(last, -HISTORY_DAYS);

        if (now !== engine.position) {
          const wasSetBack = last !== null && now < last;
          // Rings after `last` belong to a run of the clock under another date, and stay true. The
          // current minute may hold rings of such a run too, and they may be from an old week.
          const redoUntil = wasSetBack && !hasLeft ? last : now;
          yield* sql`
            DELETE FROM ring WHERE minute BETWEEN ${now} AND ${redoUntil} AND minute NOT IN (
              SELECT minute FROM ring
              WHERE minute BETWEEN ${now} AND ${redoUntil} AND state <> 'waiting'
            )`;

          const oldest = shiftDays(now, -HISTORY_DAYS);
          const after =
            last === null || wasSetBack ? addMinutes(now, -1) : last < oldest ? oldest : last;
          const recorded = new Set(
            Arr.map(yield* minutesWithRings({ after, until: now }), ({ minute }) => minute),
          );
          for (const bell of bellsBetween(week, after, now)) {
            if (!recorded.has(bell.minute)) yield* sql`INSERT INTO ring ${sql.insert(bell)}`;
          }

          const returnTo = hasLeft ? last : hasReturned ? null : engine.return_to;
          yield* sql`UPDATE engine SET position = ${now}, return_to = ${returnTo}`;
        }

        return {
          minute: now,
          waiting: yield* waiting(now),
          bellNextMinute: bellsBetween(week, now, addMinutes(now, 1)).length > 0,
        };
      }).pipe(sql.withTransaction);

      const comingBells = Effect.fnUntraced(function* (
        now: LocalMinute,
        rings: ReadonlyArray<Ring>,
      ) {
        const { live_week: week, position } = yield* readEngine;
        const today = dateOf(now);
        const yesterdayEnd = toMinute(addDays(today, -1), LAST_TIME);
        // A bell that the loop could not record yet still belongs here, or no list would show it.
        const reached = position === null || position > now ? now : position;
        // A minute that rang under a wrong clock does not ring again.
        const recorded = new Set(Arr.map(rings, ({ minute }) => minute));
        return bellsBetween(
          week,
          reached > yesterdayEnd ? reached : yesterdayEnd,
          toMinute(today, LAST_TIME),
        ).filter(({ minute }) => !recorded.has(minute));
      });

      return RingRecord.of({
        catchUp,
        waiting,

        // A problem that is already there is not written again, so a bell that waits a whole minute
        // for a speaker costs one write and not thirty.
        note: (ring, problem) =>
          sql`UPDATE ring SET problem = ${problem} WHERE id = ${ring.id} AND state = 'waiting' AND problem IS NOT ${problem}`,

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
          yield* catchUp;
          const week = yield* encodeWeek(yield* schedules.week(id));
          yield* sql`UPDATE engine SET live_week = ${week}`;
        }, sql.withTransaction),

        day: Effect.fn("RingRecord.day")(function* (date) {
          const now = yield* clock.minute;
          const rings = yield* ringsOf(date);
          return {
            rings: Arr.map(rings, (ring) => ({
              ...Struct.omit(ring, ["state"]),
              status: statusOf(ring, now),
            })),
            coming: date === dateOf(now) ? yield* comingBells(now, rings) : [],
          };
        }, sql.withTransaction),
      });
    }),
  );
}
