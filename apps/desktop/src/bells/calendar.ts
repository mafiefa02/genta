import * as Arr from "effect/Array";
import * as Order from "effect/Order";
import * as Schema from "effect/Schema";

import {
  addDays,
  dateOf,
  lastMinuteOf,
  type LocalDate,
  type LocalMinute,
  LocalTime,
  timeOf,
  toMinute,
  weekdayOf,
} from "./localTime.ts";
import {
  Bell,
  type Calendar,
  type CalendarRow,
  type CalendarRowId,
  CalendarRowName,
  type RingingPlan,
  toRingingPlan,
  type WeekPlan,
} from "./schedule.ts";
import type { Sound } from "./soundPlayer.ts";

// The page of the window imports this file, so it may import only files that need no Node, no
// Electron, and no database.

type Dates = { readonly from: LocalDate; readonly to: LocalDate };

/** What decides which bells a date has, in a plan as the user edits it or as it rings. */
type Dated<W, R> = {
  readonly week: W;
  readonly calendar: {
    readonly rows: ReadonlyArray<R & Dates & { readonly bells: W | null }>;
    readonly later: { readonly from: LocalDate; readonly week: W } | null;
  };
};

const covers = ({ from, to }: Dates, date: LocalDate) => from <= date && date <= to;

const usualWeekOn = <W, R>({ week, calendar: { later } }: Dated<W, R>, date: LocalDate) =>
  later !== null && later.from <= date ? later.week : week;

/**
 * What a date is. A day off beats a row with bells, and a row with bells beats the usual week.
 * `week` has the bells of the date, or those that it would have without its day off.
 */
export const dayOn = <W, R>(plan: Dated<W, R>, date: LocalDate) => {
  const rows = plan.calendar.rows.filter((row) => covers(row, date));
  const daysOff = rows.filter(({ bells }) => bells === null);
  const otherBells = rows.find(({ bells }) => bells !== null) ?? null;
  return {
    // Days off can overlap, and the one that ends last says how long the silence lasts.
    dayOff: Arr.sortWith(daysOff, ({ to }) => to, Order.String).at(-1) ?? null,
    otherBells,
    week: otherBells?.bells ?? usualWeekOn(plan, date),
  };
};

export type DueBell = {
  readonly minute: LocalMinute;
  readonly name: string;
  readonly sound: Sound;
};

/**
 * The bells in the minutes after `after`, up to and including `until`, in time order. It works them
 * out one date at a time, so a search for the next bell ends at the first one.
 */
export function* bellsBetween(
  plan: RingingPlan,
  after: LocalMinute,
  until: LocalMinute,
): Generator<DueBell> {
  for (let date = dateOf(after); date <= dateOf(until); date = addDays(date, 1)) {
    const { dayOff, week } = dayOn(plan, date);
    const bells = dayOff === null ? week[weekdayOf(date)] : [];
    for (const { time, name, sound } of Arr.sortWith(bells, (bell) => bell.time, Order.String)) {
      const minute = toMinute(date, time);
      if (after < minute && minute <= until) yield { minute, name, sound };
    }
  }
}

/** The plan without what is over. A later start that has come is the usual week from then on. */
export const planFrom = (plan: WeekPlan, today: LocalDate): WeekPlan => {
  const { rows, later } = plan.calendar;
  return {
    week: usualWeekOn(plan, today),
    usualSound: plan.usualSound,
    calendar: {
      rows: Arr.sortWith(
        rows.filter(({ to }) => today <= to),
        ({ from }) => from,
        Order.String,
      ),
      later: later !== null && today < later.from ? later : null,
    },
  };
};

export const toRowName = ({ id, name, from, to }: CalendarRow) => ({ id, name, from, to });

/** The page is behind: the row does not cover today any more, or a publish took the way back. */
export class CalendarOutdated extends Schema.TaggedError<CalendarOutdated>()(
  "CalendarOutdated",
  {},
) {}

/** Two rows with bells share a date, so nobody could say which of them rings. */
export class RowsOverlap extends Schema.TaggedError<RowsOverlap>()("RowsOverlap", {
  rows: Schema.Tuple([CalendarRowName, CalendarRowName]),
}) {}

/** The first two rows with bells that share a date. */
export const overlapOf = (rows: ReadonlyArray<CalendarRow>) => {
  const withBells = rows.filter(({ bells }) => bells !== null);
  for (const [index, one] of withBells.entries()) {
    const other = withBells
      .slice(index + 1)
      .find(({ from, to }) => from <= one.to && one.from <= to);
    if (other !== undefined) return [toRowName(one), toRowName(other)] as const;
  }
  return null;
};

/** Takes `today` and the dates after it out of a row. A row that began before stays, as history. */
const endBefore = (row: CalendarRow, today: LocalDate): ReadonlyArray<CalendarRow> => {
  if (row.to < today) return [row];
  return row.from < today ? [{ ...row, to: addDays(today, -1) }] : [];
};

export const endRow = (
  rows: ReadonlyArray<CalendarRow>,
  id: CalendarRowId,
  today: LocalDate,
): ReadonlyArray<CalendarRow> =>
  rows.flatMap((row) => (row.id === id ? endBefore(row, today) : [row]));

/**
 * The rows to make live, and the dates before `today` of the live rows that they leave out. A clock
 * that is set back can bring those dates again, and a day off among them had no bell to miss.
 */
export const withHistory = (
  { rows, later }: Calendar,
  live: Calendar,
  today: LocalDate,
): Calendar => {
  const kept = new Set(rows.map(({ id }) => id));
  const leftOut = live.rows.filter(({ id }) => !kept.has(id));
  return { rows: [...rows, ...leftOut.flatMap((row) => endBefore(row, today))], later };
};

/** `isLastDay` speaks about the row. The next date can still be a day off of another row. */
const special = { row: CalendarRowName, isLastDay: Schema.Boolean };
export const DayKind = Schema.TaggedUnion({ Usual: {}, DayOff: special, OtherBells: special });
export type DayKind = typeof DayKind.Type;

export const kindOfDay = (plan: WeekPlan, date: LocalDate): DayKind => {
  const { dayOff, otherBells } = dayOn(plan, date);
  const row = dayOff ?? otherBells;
  if (row === null) return { _tag: "Usual" };
  return {
    _tag: dayOff === null ? "OtherBells" : "DayOff",
    row: toRowName(row),
    isLastDay: row.to === date,
  };
};

const BellTimes = Schema.Array(Schema.Struct({ time: LocalTime, name: Bell.fields.name }));

/** What a publish would do to the bells of today that are still to come. */
export const ChangeToday = Schema.Struct({
  /** What today becomes. */
  day: DayKind,
  /** They would not ring any more. */
  lost: BellTimes,
  /** They would ring too. */
  gained: BellTimes,
  /** They would still ring, with another sound. */
  otherSound: BellTimes,
});

/** The bells of `some` that have no partner in `others`. Two bells of a minute can be equal. */
const without = (
  some: ReadonlyArray<DueBell>,
  others: ReadonlyArray<DueBell>,
  isSame: (one: DueBell, other: DueBell) => boolean,
) => {
  const left = [...others];
  return some.filter((bell) => {
    const index = left.findIndex((other) => isSame(bell, other));
    if (index !== -1) left.splice(index, 1);
    return index === -1;
  });
};
const sameName = (one: DueBell, other: DueBell) =>
  one.minute === other.minute && one.name === other.name;
const sameBell = (one: DueBell, other: DueBell) =>
  sameName(one, other) && one.sound === other.sound;
const timesOf = (bells: ReadonlyArray<DueBell>) =>
  bells.map(({ minute, name }) => ({ time: timeOf(minute), name }));

type Moment = {
  readonly minute: LocalMinute;
  /** The minutes of today that are over, although the clock has not reached them. */
  readonly over?: ReadonlySet<LocalMinute>;
};

/** What happens to the rest of today when `draft` takes the place of `live` in this minute. */
export const changeToday = (
  live: WeekPlan,
  draft: WeekPlan,
  { minute, over = new Set() }: Moment,
): typeof ChangeToday.Type => {
  const today = dateOf(minute);
  const restOf = (plan: WeekPlan) =>
    [...bellsBetween(toRingingPlan(plan), minute, lastMinuteOf(today))].filter(
      (bell) => !over.has(bell.minute),
    );
  const [before, after] = [restOf(live), restOf(draft)];
  const gained = without(after, before, sameName);
  return {
    day: kindOfDay(draft, today),
    lost: timesOf(without(before, after, sameName)),
    gained: timesOf(gained),
    otherSound: timesOf(without(without(after, before, sameBell), gained, sameName)),
  };
};
