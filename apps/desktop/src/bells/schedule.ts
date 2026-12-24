import * as Schema from "effect/Schema";

import { LocalTime, type Weekday } from "./localTime.ts";
import { Sound } from "./soundPlayer.ts";

/** Builds a value for each weekday. */
export const everyDay = <A>(make: (day: Weekday) => A) => ({
  monday: make("monday"),
  tuesday: make("tuesday"),
  wednesday: make("wednesday"),
  thursday: make("thursday"),
  friday: make("friday"),
  saturday: make("saturday"),
  sunday: make("sunday"),
});

export const Bell = Schema.Struct({
  time: LocalTime,
  name: Schema.NonEmptyString,
  sound: Sound,
});
export type Bell = typeof Bell.Type;

export const DayPlanId = Schema.NonEmptyString.pipe(Schema.brand("DayPlanId"));
export type DayPlanId = typeof DayPlanId.Type;

/** Bells may share a minute. They ring in the order of the list. */
export const DayPlan = Schema.Struct({
  id: DayPlanId,
  name: Schema.NonEmptyString,
  bells: Schema.Array(Bell),
});
export type DayPlan = typeof DayPlan.Type;

export const ScheduleId = Schema.NonEmptyString.pipe(Schema.brand("ScheduleId"));
export type ScheduleId = typeof ScheduleId.Type;

/** A weekday without a day plan has no bells. */
export const Schedule = Schema.Struct({
  id: ScheduleId,
  name: Schema.NonEmptyString,
  ...everyDay(() => Schema.NullOr(DayPlanId)),
});
export type Schedule = typeof Schedule.Type;

/** The bells of each weekday, copied out of the day plans, so later edits cannot reach them. */
export const Week = Schema.Struct(everyDay(() => Schema.Array(Bell)));
export type Week = typeof Week.Type;
