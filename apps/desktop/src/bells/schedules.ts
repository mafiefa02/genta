import type * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import * as SqlSchema from "effect/sql/SqlSchema";

import { DayPlan, DayPlanId, everyDay, Schedule, ScheduleId, type Week } from "./schedule.ts";

const DayPlanRow = Schema.Struct({
  ...DayPlan.fields,
  bells: Schema.fromJsonString(DayPlan.fields.bells),
});

type StoreError = SqlError.SqlError | Schema.SchemaError;

/** The day plans and schedules that staff edit. Nothing here changes what rings. */
export class Schedules extends Context.Service<
  Schedules,
  {
    /** Adds the plan, or replaces the one with the same id. */
    readonly saveDayPlan: (plan: DayPlan) => Effect.Effect<void, StoreError>;
    readonly dayPlans: Effect.Effect<ReadonlyArray<DayPlan>, StoreError>;
    /** Adds the schedule, or replaces the one with the same id. Its day plans must exist. */
    readonly saveSchedule: (schedule: Schedule) => Effect.Effect<void, StoreError>;
    readonly schedules: Effect.Effect<ReadonlyArray<Schedule>, StoreError>;
    /** The bells that the schedule gives each weekday now. */
    readonly week: (id: ScheduleId) => Effect.Effect<Week, StoreError | Cause.NoSuchElementError>;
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
        Result: Schedule,
        execute: (id) => sql`SELECT * FROM schedule WHERE id = ${id}`,
      });
      const bellsOf = (id: DayPlanId | null) =>
        id === null ? Effect.succeed([]) : Effect.map(findDayPlan(id), (plan) => plan.bells);

      return Schedules.of({
        saveDayPlan: SqlSchema.void({
          Request: DayPlanRow,
          execute: (row) =>
            sql`INSERT INTO day_plan ${sql.insert(row)} ON CONFLICT (id) DO UPDATE SET ${sql.update(row, ["id"])}`,
        }),
        dayPlans: SqlSchema.findAll({
          Request: Schema.Void,
          Result: DayPlanRow,
          execute: () => sql`SELECT * FROM day_plan ORDER BY name, id`,
        })(),
        saveSchedule: SqlSchema.void({
          Request: Schedule,
          execute: (row) =>
            sql`INSERT INTO schedule ${sql.insert(row)} ON CONFLICT (id) DO UPDATE SET ${sql.update(row, ["id"])}`,
        }),
        schedules: SqlSchema.findAll({
          Request: Schema.Void,
          Result: Schedule,
          execute: () => sql`SELECT * FROM schedule ORDER BY name, id`,
        })(),
        week: Effect.fn("Schedules.week")(function* (id) {
          const schedule = yield* findSchedule(id);
          return yield* Effect.all(everyDay((day) => bellsOf(schedule[day])));
        }),
      });
    }),
  );
}
