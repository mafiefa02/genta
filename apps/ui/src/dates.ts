import { overlapOf } from "@genta/desktop/bells/calendar";
import { addDays, LocalDate, type LocalMinute, weekdayOf } from "@genta/desktop/bells/localTime";
import { Calendar, CalendarRow, CalendarRowId, Week } from "@genta/desktop/bells/schedule";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Schema from "effect/Schema";

import { isEmpty } from "./editing.ts";
import { MONTHS, WEEKDAYS } from "./words.ts";

const { from, to } = CalendarRow.fields;
const Dates = Schema.Struct({ from, to });
type Dates = typeof Dates.Type;

/** A row of the calendar as the user types it. */
export const DateRow = Schema.Struct({
  id: CalendarRowId,
  /** Empty until the user names it. `toCalendarRow` gives it a name. */
  name: Schema.String,
  dates: Schema.NullOr(Dates),
  /** What the user typed for the dates when it is no date. */
  mistyped: Schema.NullOr(Schema.String),
  bells: Schema.NullOr(Week),
});
export type DateRow = typeof DateRow.Type;

/** The calendar as the user edits it. It can hold rows that Genta does not take yet. */
export const Listing = Schema.Struct({
  rows: Schema.Array(DateRow),
  later: Calendar.fields.later,
});
export type Listing = typeof Listing.Type;

const OF_MONTH = Order.mapInput(
  Order.String,
  ({ from: first, id }: CalendarRow) => `${first} ${id}`,
);
const inOrder = ({ rows, later }: Calendar): Calendar => ({
  rows: Arr.sort(
    rows.map((row) => ({
      ...row,
      bells: row.bells !== null && isEmpty(row.bells) ? null : row.bells,
    })),
    OF_MONTH,
  ),
  later,
});
const equalCalendars = Schema.toEquivalence(Calendar);
/** Genta sorts the rows, and takes a row without any bells for a day off. */
export const sameCalendar = (one: Calendar, other: Calendar) =>
  equalCalendars(inOrder(one), inOrder(other));
export const sameRows = Schema.toEquivalence(Schema.Array(DateRow));

type Typed = { readonly day: number; readonly month: number | null; readonly year: number | null };

const DATE =
  /^(?:[a-z]+\.?(?:,\s*|\s+))?(\d{1,2})(?:(?:\s*[/.]\s*|\s+|(?=[a-z]))(\d{1,2}|[a-z]{3,}))?(?:[/. ]\s*(\d{4}|\d{2}))?$/i;
const BETWEEN = /\s*(?:–|—|-|\bsampai\b|\bs\/d\b)\s*/i;

const monthOf = (typed: string) => {
  const number = Number(typed);
  if (!Number.isNaN(number)) return number;
  const word = typed.toLowerCase();
  return MONTHS.findIndex((month) => month.toLowerCase().startsWith(word)) + 1 || undefined;
};

const readOne = (typed: string): Typed | undefined => {
  const match = DATE.exec(typed);
  if (match === null) return undefined;
  const [, day, monthTyped, year] = match;
  const month = monthTyped === undefined ? null : monthOf(monthTyped);
  if (month === undefined) return undefined;
  return {
    day: Number(day),
    month,
    year: year === undefined ? null : Number(year) + (year.length === 2 ? 2000 : 0),
  };
};

/** Dashes stand in dates too, as in `21-1` and `21-1-2027`. */
const withoutDashes = (typed: string) =>
  typed
    .replace(/(\d{1,2})-(\d{1,2})-(\d{4}|\d{2})(?!\d)/g, "$1/$2/$3")
    .replace(/^(\d{1,2})-(\d{1,2})$/, (range, one: string, two: string) =>
      Number(one) > Number(two) && Number(two) <= 12 ? `${one}/${two}` : range,
    );

const toDate = (year: number, month: number, day: number) =>
  Option.getOrUndefined(
    LocalDate.makeOption([year, month, day].map((part) => String(part).padStart(2, "0")).join("-")),
  );

// A longer one without a year is a range whose ends were swapped.
const LONGEST = 300;

export type NoDates = "unreadable" | "missing" | "backwards" | "past";

/**
 * Reads `21/1`, `21 jan`, `10/3–16/3`, and `10-16 mar`. A date without a year is the next one that
 * is not over.
 */
export const parseDates = (typed: string, today: LocalDate): Dates | NoDates => {
  const parts = withoutDashes(typed.trim()).split(BETWEEN).map(readOne);
  const [first, last = first] = parts;
  if (parts.length > 2 || first === undefined || last === undefined || parts.includes(undefined)) {
    return "unreadable";
  }
  const [thisYear, thisMonth, thisDay] = today.split("-").map(Number);
  if (thisYear === undefined || thisMonth === undefined || thisDay === undefined) return "missing";
  const comingMonth = last.day < thisDay ? (thisMonth % 12) + 1 : thisMonth;
  const endMonth = last.month ?? first.month ?? comingMonth;
  const startMonth = first.month ?? endMonth;
  const years =
    last.year === null ? [first.year ?? thisYear, (first.year ?? thisYear) + 1] : [last.year];
  const found = years.flatMap((year) => {
    const end = toDate(year, endMonth, last.day);
    // A range such as 28/12–3/1 begins in the year before.
    const isOverNewYear = first.year === null && startMonth > endMonth;
    const start = toDate(first.year ?? (isOverNewYear ? year - 1 : year), startMonth, first.day);
    return start === undefined || end === undefined ? [] : [{ from: start, to: end }];
  });
  if (found.length === 0) return "missing";
  const isBackwards = (dates: Dates) =>
    dates.from > dates.to ||
    (first.year === null && last.year === null && addDays(dates.from, LONGEST) < dates.to);
  const forward = found.filter((dates) => !isBackwards(dates));
  if (forward.length === 0) return "backwards";
  return forward.find((dates) => today <= dates.to) ?? "past";
};

/** The weekdays that some of these dates have, in week order. */
export const weekdaysIn = ({ from: first, to: last }: Dates) => {
  const days = new Set(
    Arr.range(0, 6)
      .map((count) => addDays(first, count))
      .filter((date) => date <= last)
      .map(weekdayOf),
  );
  return WEEKDAYS.filter((day) => days.has(day));
};

/** The names that Genta gives, as long as the user gives none. */
const NAMELESS = { dayOff: "Libur", bells: "Bel khusus" };
export const isNamedByGenta = (name: string) =>
  name === "" || name === NAMELESS.dayOff || name === NAMELESS.bells;

export const nameOf = ({ name, bells }: Pick<DateRow, "name" | "bells">) => {
  if (!isNamedByGenta(name)) return name;
  return bells === null ? NAMELESS.dayOff : NAMELESS.bells;
};

/** An untouched new row. */
export const isBlank = ({ name, dates, mistyped }: DateRow) =>
  name === "" && dates === null && mistyped === null;

const toCalendarRow = (row: DateRow): ReadonlyArray<CalendarRow> =>
  row.dates === null ? [] : [{ id: row.id, name: nameOf(row), ...row.dates, bells: row.bells }];

const byDate = Order.mapInput(Order.String, ({ dates }: DateRow) => dates?.from ?? "9999");

/** Puts the rows that Genta did not take among those that it has. */
export const listingOf = (
  { rows, later }: Calendar,
  unfinished: ReadonlyArray<DateRow>,
): Listing => {
  const taken = new Set(unfinished.map(({ id }) => id));
  const saved = rows
    .filter(({ id }) => !taken.has(id))
    .map((row) => ({
      id: row.id,
      name: row.name,
      dates: { from: row.from, to: row.to },
      mistyped: null,
      bells: row.bells,
    }));
  return { rows: Arr.sort([...saved, ...unfinished], byDate), later };
};

/** What Genta can save of a list, and the rows that wait for the user. */
export const split = ({ rows, later }: Listing) => {
  const saved: Array<CalendarRow> = [];
  const unfinished: Array<DateRow> = [];
  for (const row of rows) {
    const next = toCalendarRow(row);
    const isTaken = next.length > 0 && overlapOf([...saved, ...next]) === null;
    if (isTaken) saved.push(...next);
    if ((!isTaken || row.mistyped !== null) && !isBlank(row)) unfinished.push(row);
  }
  return { calendar: { rows: saved, later } satisfies Calendar, unfinished };
};

/** The first two rows with bells that share a date. Genta could not know which bells to ring. */
export const clashOf = (rows: ReadonlyArray<DateRow>) => overlapOf(rows.flatMap(toCalendarRow));

/** The first row that has no dates that Genta can read. */
export const withoutDates = ({ rows }: Listing) =>
  rows.find((row) => row.mistyped !== null || (row.dates === null && !isBlank(row)));

const change = (listing: Listing, id: CalendarRowId, fields: Partial<DateRow>): Listing => ({
  ...listing,
  rows: listing.rows.map((row) => (row.id === id ? { ...row, ...fields } : row)),
});

export const setDates = (
  listing: Listing,
  {
    id,
    typed,
    today,
  }: { readonly id: CalendarRowId; readonly typed: string; readonly today: LocalDate },
): Listing => {
  const row = listing.rows.find((each) => each.id === id);
  if (row === undefined) return listing;
  if (typed.trim() === "" && row.dates === null) return change(listing, id, { mistyped: null });
  const dates = parseDates(typed, today);
  return typeof dates === "string"
    ? change(listing, id, { mistyped: typed })
    : change(listing, id, { dates, mistyped: null });
};

export const setName = (listing: Listing, id: CalendarRowId, typed: string) => {
  const row = listing.rows.find((each) => each.id === id);
  const name = typed.trim();
  // Like a bell, a row that had a name never loses it.
  return change(listing, id, {
    name: name === "" && row !== undefined && row.name !== "" ? nameOf({ ...row, name }) : name,
  });
};

export const setBells = (listing: Listing, id: CalendarRowId, bells: Week) =>
  change(listing, id, { bells: isEmpty(bells) ? null : bells });

/**
 * Adds a row, or returns to the untouched one. Genta can still know rows that are over and that the
 * page does not get, so the minute keeps the new `id` apart from theirs.
 */
export const add = (listing: Listing, minute: LocalMinute) => {
  const blank = listing.rows.find(isBlank);
  if (blank !== undefined) return { listing, id: blank.id };
  const used = new Set<string>(listing.rows.map(({ id }) => id));
  const place = Arr.range(1, listing.rows.length + 1).find(
    (each) => !used.has(`${minute}/${each}`),
  );
  const id = CalendarRowId.make(`${minute}/${place}`);
  const row = { id, name: "", dates: null, mistyped: null, bells: null };
  return { listing: { ...listing, rows: [...listing.rows, row] }, id };
};

/** Reads the date that a change of the usual week begins on. `null` is at once. */
export const parseStart = (
  typed: string,
  today: LocalDate,
): { readonly startsOn: LocalDate | null } | { readonly why: NoDates } => {
  const text = typed.trim();
  if (text === "" || /^sekarang$/i.test(text)) return { startsOn: null };
  const dates = parseDates(text, today);
  if (typeof dates === "string") return { why: dates };
  if (dates.from !== dates.to) return { why: "unreadable" };
  return { startsOn: dates.from === today ? null : dates.from };
};
