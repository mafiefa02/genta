import * as Schema from "effect/Schema";

import { LocalDate, LocalTime, type Weekday } from "./localTime.ts";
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

/** The bells of each weekday, copied out of the day plans, so later edits cannot reach them. */
export const Week = Schema.Struct(everyDay(() => Schema.Array(Bell)));
export type Week = typeof Week.Type;

export const CalendarRowId = Schema.NonEmptyString.pipe(Schema.brand("CalendarRowId"));
export type CalendarRowId = typeof CalendarRowId.Type;

/** What a row says about its dates. `to` is the last one, and one date has the same in both. */
export const CalendarRowName = Schema.Struct({
  id: CalendarRowId,
  name: Schema.NonEmptyString,
  from: LocalDate,
  to: LocalDate,
});

/** Dates that do not follow the usual week. Without bells of their own, they are days off. */
export const CalendarRow = Schema.Struct({
  ...CalendarRowName.fields,
  bells: Schema.NullOr(Week),
}).check(Schema.makeFilter(({ from, to }) => from <= to));
export type CalendarRow = typeof CalendarRow.Type;

/** Everything about dates that a person plans. The usual week rings on every other date. */
export const Calendar = Schema.Struct({
  rows: Schema.Array(CalendarRow).check(
    Schema.makeFilter((rows) => new Set(rows.map(({ id }) => id)).size === rows.length),
  ),
  /** From this date on, another week is the usual one. */
  later: Schema.NullOr(Schema.Struct({ from: LocalDate, week: Week })),
});
export type Calendar = typeof Calendar.Type;

export const NO_DATES: Calendar = { rows: [], later: null };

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
  calendar: Calendar,
  ...everyDay(() => Schema.NullOr(DayPlanId)),
});
export type Schedule = typeof Schedule.Type;

/** Everything that a publish makes live. */
export type WeekPlan = {
  readonly week: Week;
  readonly usualSound: Sound;
  readonly calendar: Calendar;
};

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

/** The calendar as the engine rings it. */
export const RingingCalendar = Schema.Struct({
  rows: Schema.Array(
    Schema.Struct({ from: LocalDate, to: LocalDate, bells: Schema.NullOr(RingingWeek) }),
  ),
  later: Schema.NullOr(Schema.Struct({ from: LocalDate, week: RingingWeek })),
});

export type RingingPlan = {
  readonly week: RingingWeek;
  readonly calendar: typeof RingingCalendar.Type;
};

export const toRingingPlan = ({ week, usualSound, calendar }: WeekPlan): RingingPlan => {
  const ringing = (each: Week): RingingWeek =>
    everyDay((day) =>
      each[day].map((bell) => ({ ...bell, sound: soundOf(bell.sound, usualSound) })),
    );
  return {
    week: ringing(week),
    calendar: {
      rows: calendar.rows.map(({ from, to, bells }) => ({
        from,
        to,
        bells: bells && ringing(bells),
      })),
      later: calendar.later && { from: calendar.later.from, week: ringing(calendar.later.week) },
    },
  };
};
