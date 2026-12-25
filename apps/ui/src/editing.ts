import { LocalTime, Weekday } from "@genta/desktop/bells/localTime";
import { Bell, everyDay, Week } from "@genta/desktop/bells/schedule";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Schema from "effect/Schema";

import { WEEKDAYS } from "./words.ts";

const Row = Schema.Struct({
  id: Schema.Int,
  time: Schema.NullOr(LocalTime),
  name: Schema.String,
  sound: Bell.fields.sound,
  /** Genta made this row, and the user has not typed its time. */
  suggested: Schema.Boolean,
});
export type Row = typeof Row.Type;

/** One list of bells, and the weekdays that it will replace. */
export const Editing = Schema.Struct({
  /** The bells of a day while the list does not apply to it. */
  base: Week,
  days: Schema.Array(Weekday),
  rows: Schema.Array(Row),
  /** What `clear` removed, until the user goes on without it. */
  cleared: Schema.NullOr(Schema.Array(Row)),
  nextId: Schema.Int,
});
export type Editing = typeof Editing.Type;

const sameBells = Schema.toEquivalence(Schema.Array(Bell));
export const sameWeek = Schema.toEquivalence(Week);

const NAMELESS = "Bel";

/** Reads `7`, `730`, `0730` and `7.30`. The number pad of an Indonesian keyboard types a comma. */
export const parseTime = (typed: string): LocalTime | undefined => {
  const match = /^(\d{1,2})(?:[.,: ]?(\d{2}))?$/.exec(typed.trim());
  if (match === null) return undefined;
  const [, hour = "", minute = "00"] = match;
  return Option.getOrUndefined(LocalTime.makeOption(`${hour.padStart(2, "0")}:${minute}`));
};

/** An untouched new row. It is not a bell yet. */
export const isBlank = (row: Row) => row.suggested && row.name === "";

const byTime = Order.mapInput(Order.String, (row: Row) => row.time ?? "24:00");
const inOrder = (rows: ReadonlyArray<Row>) => Arr.sort(rows, byTime);

const bellsOf = (rows: ReadonlyArray<Row>): ReadonlyArray<Bell> =>
  inOrder(rows).flatMap((row) =>
    row.time === null || isBlank(row)
      ? []
      : [{ time: row.time, name: row.name === "" ? NAMELESS : row.name, sound: row.sound }],
  );

const edit = (base: Week, days: ReadonlyArray<Weekday>, bells: ReadonlyArray<Bell>): Editing => ({
  base,
  days,
  rows: inOrder(bells.map((bell, id) => ({ ...bell, id, suggested: false }))),
  cleared: null,
  nextId: bells.length,
});

/** Starts from the bells of `day`, for every day that has the same bells. */
export const start = (live: Week, day: Weekday): Editing => {
  const bells = live[day];
  const isEmpty = WEEKDAYS.every((each) => live[each].length === 0);
  const same = WEEKDAYS.filter((each) => sameBells(live[each], bells));
  return edit(live, isEmpty ? [] : bells.length === 0 ? [day] : same, bells);
};

export const changedDays = (live: Week, draft: Week) =>
  WEEKDAYS.filter((day) => !sameBells(live[day], draft[day]));

/** Goes on with a saved draft. A day that the user drops from it gets its live bells back. */
export const resume = (live: Week, draft: Week): Editing => {
  const [first = "monday", ...others] = changedDays(live, draft);
  const days = [first, ...others.filter((day) => sameBells(draft[day], draft[first]))];
  const base = everyDay((day) => (days.includes(day) ? live[day] : draft[day]));
  return edit(base, days, draft[first]);
};

/** The whole week with the list on its days, which is what Genta saves. */
export const weekOf = ({ base, days, rows }: Editing): Week => {
  const bells = bellsOf(rows);
  return everyDay((day) => (days.includes(day) ? bells : base[day]));
};

export const hasBells = ({ rows }: Editing) => rows.some((row) => !isBlank(row));

/** The first bell that cannot be saved. */
export const withoutTime = ({ rows }: Editing) =>
  rows.find((row) => row.time === null && !isBlank(row));

const change = (editing: Editing, id: number, fields: Partial<Row>): Editing => ({
  ...editing,
  rows: editing.rows.map((row) => (row.id === id ? { ...row, ...fields } : row)),
});

export const setTime = (editing: Editing, id: number, typed: string): Editing => {
  const time = parseTime(typed);
  const row = editing.rows.find((each) => each.id === id);
  if (time === undefined || row === undefined || row.time === time) return editing;
  return change(editing, id, { time, suggested: false });
};

export const setName = (editing: Editing, id: number, typed: string) => {
  const name = typed.trim();
  const row = editing.rows.find((each) => each.id === id);
  // Nobody can tell two nameless bells apart, so a bell that had a name never loses it.
  return change(editing, id, { name: name === "" && row?.name !== "" ? NAMELESS : name });
};

const minutesOf = (time: LocalTime) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

const guessTime = (rows: ReadonlyArray<Row>): LocalTime | null => {
  const [one, two] = inOrder(rows)
    .flatMap((row) => (row.time === null ? [] : [minutesOf(row.time)]))
    .slice(-2);
  if (one === undefined || two === undefined || one === two) return null;
  const guess = 2 * two - one;
  return parseTime(`${Math.floor(guess / 60)}.${String(guess % 60).padStart(2, "0")}`) ?? null;
};

/** Adds a row, or returns to the untouched row that is already there. */
export const add = (editing: Editing): { readonly editing: Editing; readonly id: number } => {
  const blank = editing.rows.find(isBlank);
  if (blank !== undefined) return { editing, id: blank.id };
  const id = editing.nextId;
  const row = { id, time: guessTime(editing.rows), name: "", sound: null, suggested: true };
  return { editing: { ...editing, rows: [...editing.rows, row], nextId: id + 1 }, id };
};

export const remove = (editing: Editing, id: number): Editing => ({
  ...editing,
  rows: editing.rows.filter((row) => row.id !== id),
});

export const clear = (editing: Editing): Editing => ({
  ...editing,
  rows: [],
  cleared: editing.rows,
});

export const restore = (editing: Editing): Editing => ({
  ...editing,
  rows: editing.cleared ?? editing.rows,
  cleared: null,
});

export const toggleDay = (editing: Editing, day: Weekday): Editing => ({
  ...editing,
  days: WEEKDAYS.filter((each) => editing.days.includes(each) !== (each === day)),
});

export const isSorted = ({ rows }: Editing) =>
  inOrder(rows).every((row, index) => row === rows[index]);

export const sortRows = (editing: Editing): Editing => ({
  ...editing,
  rows: inOrder(editing.rows),
});
