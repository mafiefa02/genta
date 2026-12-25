import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** A date, such as `2027-01-19`. */
export const LocalDate = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/),
  // JavaScript reads February 30 as March 2.
  Schema.makeFilter((text) =>
    Option.exists(DateTime.make(text), (date) => DateTime.formatIsoDateUtc(date) === text),
  ),
).pipe(Schema.brand("LocalDate"));
export type LocalDate = typeof LocalDate.Type;

/** A wall-clock time, such as `06:45`. */
export const LocalTime = Schema.String.check(Schema.isPattern(/^([01]\d|2[0-3]):[0-5]\d$/)).pipe(
  Schema.brand("LocalTime"),
);
export type LocalTime = typeof LocalTime.Type;

/** A date and a wall-clock time, such as `2027-01-19 06:45`. Text order is time order. */
export const LocalMinute = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2} ([01]\d|2[0-3]):[0-5]\d$/),
).pipe(Schema.brand("LocalMinute"));
export type LocalMinute = typeof LocalMinute.Type;

const WEEKDAYS = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
] as const;
export const Weekday = Schema.Literals(WEEKDAYS);
export type Weekday = typeof Weekday.Type;

export const toMinute = (date: LocalDate, time: LocalTime) => LocalMinute.make(`${date} ${time}`);

export const lastMinuteOf = (date: LocalDate) => LocalMinute.make(`${date} 23:59`);

export const dateOf = (minute: LocalMinute) => LocalDate.make(minute.slice(0, 10));

export const timeOf = (minute: LocalMinute) => LocalTime.make(minute.slice(11));

/** Writes a time as Indonesian does, such as `06.45`. */
export const showTime = (time: LocalTime) => time.replace(":", ".");

/** Takes the local date and time that `instant` shows in its own time zone. */
export const minuteOf = (instant: DateTime.DateTime) =>
  LocalMinute.make(DateTime.formatIsoOffset(instant).slice(0, 16).replace("T", " "));

// A date has the same weekday, and a day the same 1440 minutes, in every time zone. UTC has no
// summer time, so the arithmetic on local values borrows it.
export const weekdayOf = (date: LocalDate): Weekday =>
  Arr.getUnsafe(WEEKDAYS, DateTime.getPartUtc(DateTime.makeUnsafe(date), "weekDay"));

export const addDays = (date: LocalDate, days: number) =>
  LocalDate.make(DateTime.formatIsoDateUtc(DateTime.add(DateTime.makeUnsafe(date), { days })));

export const addMinutes = (minute: LocalMinute, minutes: number) =>
  minuteOf(DateTime.add(DateTime.makeUnsafe(`${minute.replace(" ", "T")}Z`), { minutes }));
