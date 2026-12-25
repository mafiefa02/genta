import * as Schema from "effect/Schema";

import { LocalTime, type Weekday } from "./localTime.ts";
import { Sound, SoundFile } from "./soundPlayer.ts";

export const everyDay = <A>(make: (day: Weekday) => A) => ({
  monday: make("monday"),
  tuesday: make("tuesday"),
  wednesday: make("wednesday"),
  thursday: make("thursday"),
  friday: make("friday"),
  saturday: make("saturday"),
  sunday: make("sunday"),
});

/**
 * What a bell says when it keeps the bell that ships with Genta, whatever the usual sound is. A
 * `SoundFile` has no colon, so no file can have this name.
 */
export const SHIPPED_BELL = ":shipped";

/** `null` is the usual sound. Everything else makes the bell an exception. */
export const BellSound = Schema.NullOr(Schema.Union([Schema.Literal(SHIPPED_BELL), SoundFile]));
export type BellSound = typeof BellSound.Type;

export const Bell = Schema.Struct({
  time: LocalTime,
  name: Schema.NonEmptyString,
  sound: BellSound,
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
  /** The usual sound, for every bell that is no exception. */
  sound: Sound,
  ...everyDay(() => Schema.NullOr(DayPlanId)),
});
export type Schedule = typeof Schedule.Type;

/** The bells of each weekday, copied out of the day plans, so later edits cannot reach them. */
export const Week = Schema.Struct(everyDay(() => Schema.Array(Bell)));
export type Week = typeof Week.Type;

/** Everything that a publish makes live. */
export type WeekPlan = { readonly week: Week; readonly usualSound: Sound };

/** The file that a bell plays, or `null` for the bell that ships with Genta. */
export const soundOf = (sound: BellSound, usualSound: Sound): Sound => {
  if (sound === null) return usualSound;
  return sound === SHIPPED_BELL ? null : sound;
};

/** A week as the engine rings it. Here `null` is the bell that ships with Genta. */
export const RingingWeek = Schema.Struct(
  everyDay(() => Schema.Array(Schema.Struct({ ...Bell.fields, sound: Sound }))),
);
export type RingingWeek = typeof RingingWeek.Type;

export const toRingingWeek = ({ week, usualSound }: WeekPlan): RingingWeek =>
  everyDay((day) => week[day].map((bell) => ({ ...bell, sound: soundOf(bell.sound, usualSound) })));
