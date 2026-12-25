import type * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import * as SqlSchema from "effect/sql/SqlSchema";

import {
  Calendar,
  DayPlan,
  DayPlanId,
  everyDay,
  Schedule,
  ScheduleId,
  type WeekPlan,
} from "./schedule.ts";

const DayPlanRow = Schema.Struct({
  ...DayPlan.fields,
  bells: Schema.fromJsonString(DayPlan.fields.bells),
});

const ScheduleRow = Schema.Struct({
  ...Schedule.fields,
  calendar: Schema.fromJsonString(Calendar),
});

type StoreError = SqlError.SqlError | Schema.SchemaError;

/** The day plans and schedules that the user edits. Nothing here changes what rings. */
export class Schedules extends Context.Service<
  Schedules,
  {
    /** Adds the plan, or replaces the one with the same id. */
    readonly saveDayPlan: (plan: DayPlan) => Effect.Effect<void, StoreError>;
    readonly dayPlans: Effect.Effect<ReadonlyArray<DayPlan>, StoreError>;
    /** Adds the schedule, or replaces the one with the same id. Its day plans must exist. */
    readonly saveSchedule: (schedule: Schedule) => Effect.Effect<void, StoreError>;
    readonly schedules: Effect.Effect<ReadonlyArray<Schedule>, StoreError>;
    /** Saves it as a schedule in which every weekday has a day plan of its own. */
    readonly saveWeekPlan: (id: ScheduleId, plan: WeekPlan) => Effect.Effect<void, StoreError>;
    /** Replaces the calendar of a schedule, and does nothing when there is no such schedule. */
    readonly saveCalendar: (id: ScheduleId, calendar: Calendar) => Effect.Effect<void, StoreError>;
    /** The bells that the schedule gives each weekday now, their usual sound, and the calendar. */
    readonly weekPlan: (
      id: ScheduleId,
    ) => Effect.Effect<WeekPlan, StoreError | Cause.NoSuchElementError>;
  }
>()("genta/bells/Schedules") {
  static readonly layer = Layer.effect(
    Schedules,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const findDayPlan = SqlSchema.findOne({
        Request: DayPlanId,
        Result: DayPlanRow,
        execute: (id) => sql`SELECT * FROM day_plan WHERE id = ${id}`,
      });
      const findSchedule = SqlSchema.findOne({
        Request: ScheduleId,
        Result: ScheduleRow,
        execute: (id) => sql`SELECT * FROM schedule WHERE id = ${id}`,
      });
      const bellsOf = (id: DayPlanId | null) =>
        id === null ? Effect.succeed([]) : Effect.map(findDayPlan(id), (plan) => plan.bells);

      const saveDayPlan = SqlSchema.void({
        Request: DayPlanRow,
        execute: (row) =>
          sql`INSERT INTO day_plan ${sql.insert(row)} ON CONFLICT (id) DO UPDATE SET ${sql.update(row, ["id"])}`,
      });
      const saveSchedule = SqlSchema.void({
        Request: ScheduleRow,
        execute: (row) =>
          sql`INSERT INTO schedule ${sql.insert(row)} ON CONFLICT (id) DO UPDATE SET ${sql.update(row, ["id"])}`,
      });

      const saveCalendar = SqlSchema.void({
        Request: Schema.Struct({ id: ScheduleId, calendar: ScheduleRow.fields.calendar }),
        execute: ({ id, calendar }) =>
          sql`UPDATE schedule SET calendar = ${calendar} WHERE id = ${id}`,
      });

      return Schedules.of({
        saveDayPlan,
        dayPlans: SqlSchema.findAll({
          Request: Schema.Void,
          Result: DayPlanRow,
          execute: () => sql`SELECT * FROM day_plan ORDER BY name, id`,
        })(),
        saveSchedule,
        schedules: SqlSchema.findAll({
          Request: Schema.Void,
          Result: ScheduleRow,
          execute: () => sql`SELECT * FROM schedule ORDER BY name, id`,
        })(),
        saveWeekPlan: Effect.fn("Schedules.saveWeekPlan")(function* (id, plan) {
          const { week, usualSound, calendar } = plan;
          const planOf = everyDay((day) => DayPlanId.make(`${id}-${day}`));
          yield* Effect.all(
            everyDay((day) => saveDayPlan({ id: planOf[day], name: day, bells: week[day] })),
          );
          yield* saveSchedule({ id, name: id, sound: usualSound, calendar, ...planOf });
        }, sql.withTransaction),
        saveCalendar: (id, calendar) => saveCalendar({ id, calendar }),
        weekPlan: Effect.fn("Schedules.weekPlan")(function* (id) {
          const schedule = yield* findSchedule(id);
          const week = yield* Effect.all(everyDay((day) => bellsOf(schedule[day])));
          return { week, usualSound: schedule.sound, calendar: schedule.calendar };
        }),
      });
    }),
  );
}
