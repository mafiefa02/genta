import { LocalTime, Weekday } from "@genta/desktop/bells/localTime";
import { Bell, everyDay, Week } from "@genta/desktop/bells/schedule";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Schema from "effect/Schema";

import { WEEKDAYS } from "./words.ts";

export const Row = Schema.Struct({
  id: Schema.Int,
  time: Schema.NullOr(LocalTime),
  name: Schema.String,
  sound: Bell.fields.sound,
  /** Genta made this row, and the user has not typed its time. */
  suggested: Schema.Boolean,
  /** What the user typed for the time when nobody can read it as one. */
  mistyped: Schema.NullOr(Schema.String),
});
export type Row = typeof Row.Type;

const Bells = Schema.Array(Bell);

/** One list of bells, and the weekdays that it will replace. */
export const Editing = Schema.Struct({
  /** The bells of a day while the list does not apply to it. */
  base: Week,
  /**
   * The live bells that the list grew out of. `null` when a saved draft does not tell, and then the
   * bells of every day count as other ones.
   */
  origin: Schema.NullOr(Bells),
  days: Schema.Array(Weekday),
  rows: Schema.Array(Row),
  /** What `clear` removed, until the user goes on without it. */
  cleared: Schema.NullOr(Schema.Array(Row)),
  nextId: Schema.Int,
});
export type Editing = typeof Editing.Type;

const sameBells = Schema.toEquivalence(Bells);
export const sameWeek = Schema.toEquivalence(Week);

export const isEmpty = (week: Week) => WEEKDAYS.every((day) => week[day].length === 0);

const NAMELESS = "Bel";

const HOUR_AND_MINUTE = /^(\d{1,2})(?:[.,: ]?(\d{2}))?$/;

/** Reads `7`, `730`, `0730` and `7.30`. The number pad of an Indonesian keyboard types a comma. */
export const parseTime = (typed: string): LocalTime | undefined => {
  const match = HOUR_AND_MINUTE.exec(typed.trim());
  if (match === null) return undefined;
  const [, hour = "", minute = "00"] = match;
  return Option.getOrUndefined(LocalTime.makeOption(`${hour.padStart(2, "0")}:${minute}`));
};

/** Whether the text is written like a time, such as `25.00`, but no clock shows it. */
export const isNoSuchTime = (typed: string) =>
  HOUR_AND_MINUTE.test(typed.trim()) && parseTime(typed) === undefined;

/** An untouched new row. It is not a bell yet. */
export const isBlank = ({ suggested, name, mistyped, sound }: Row) =>
  suggested && name === "" && mistyped === null && sound === null;

const byTime = Order.mapInput(Order.String, (row: Row) => row.time ?? "24:00");
const inOrder = (rows: ReadonlyArray<Row>) => Arr.sort(rows, byTime);

const bellsOf = (rows: ReadonlyArray<Row>): ReadonlyArray<Bell> =>
  inOrder(rows).flatMap((row) =>
    // The user replaced the guess of Genta with something else, so the guess is not the time.
    row.time === null || isBlank(row) || (row.suggested && row.mistyped !== null)
      ? []
      : [{ time: row.time, name: row.name === "" ? NAMELESS : row.name, sound: row.sound }],
  );

const edit = (
  bells: ReadonlyArray<Bell>,
  place: Pick<Editing, "base" | "origin" | "days">,
): Editing => ({
  ...place,
  rows: inOrder(bells.map((bell, id) => ({ ...bell, id, suggested: false, mistyped: null }))),
  cleared: null,
  nextId: bells.length,
});

/** Starts from the bells of `day`, for every day that has the same bells. */
export const start = (live: Week, day: Weekday): Editing => {
  const bells = live[day];
  const same = WEEKDAYS.filter((each) => sameBells(live[each], bells));
  const days = isEmpty(live) ? [] : bells.length === 0 ? [day] : same;
  return edit(bells, { base: live, origin: bells, days });
};

/**
 * Starts the bells of dates that have none of their own. They are a copy of the usual ones, and the
 * list begins with the bells that most of the days share.
 */
export const startCopy = (usual: Week, days: ReadonlyArray<Weekday>): Editing => {
  const daysLike = (day: Weekday, among: ReadonlyArray<Weekday>) =>
    among.filter((each) => sameBells(usual[each], usual[day]));
  const largest = (among: ReadonlyArray<Weekday>) =>
    among
      .filter((day) => usual[day].length > 0)
      .map((day) => daysLike(day, among))
      .reduce((most, some) => (some.length > most.length ? some : most), []);
  const [first] = largest(days);
  if (first !== undefined) {
    return edit(usual[first], { base: usual, origin: usual[first], days: daysLike(first, days) });
  }
  // A Saturday that is worked for once has no usual bells, and it needs those of a working day.
  const [model] = largest(WEEKDAYS);
  const bells = model === undefined ? [] : usual[model];
  return edit(bells, { base: usual, origin: [], days });
};

/** The days that the user did not pick, and that still ring as usual. */
export const daysAsUsual = ({ base, days }: Editing, usual: Week, among: ReadonlyArray<Weekday>) =>
  among.filter(
    (day) => !days.includes(day) && usual[day].length > 0 && sameBells(base[day], usual[day]),
  );

export const changedDays = (live: Week, draft: Week) =>
  WEEKDAYS.filter((day) => !sameBells(live[day], draft[day]));

/** Goes on with a saved draft. A day that the user drops from it gets its live bells back. */
export const resume = (live: Week, draft: Week): Editing => {
  const [first = "monday", ...others] = changedDays(live, draft);
  const days = [first, ...others.filter((day) => sameBells(draft[day], draft[first]))];
  const base = everyDay((day) => (days.includes(day) ? live[day] : draft[day]));
  const isCopy = WEEKDAYS.some((day) => !days.includes(day) && sameBells(live[day], draft[first]));
  const isOneList = days.every((day) => sameBells(live[day], live[first]));
  return edit(draft[first], { base, origin: isOneList && !isCopy ? live[first] : null, days });
};

/** The rows of a list without a day. The week has no place for them, so the page keeps them itself. */
export const undatedRows = ({ days, rows }: Editing) =>
  days.length > 0 ? [] : rows.filter((row) => !isBlank(row));

/** Goes on with a list that has no day yet. The other changes of the draft stay in it. */
export const resumeUndated = (draft: Week, rows: ReadonlyArray<Row>): Editing => ({
  base: draft,
  origin: null,
  days: [],
  rows,
  cleared: null,
  nextId: Math.max(...rows.map(({ id }) => id)) + 1,
});

/** The whole week with the list on its days, which is what Genta saves. */
export const weekOf = ({ base, days, rows }: Editing): Week => {
  const bells = bellsOf(rows);
  return everyDay((day) => (days.includes(day) ? bells : base[day]));
};

export const hasBells = ({ rows }: Editing) => rows.some((row) => !isBlank(row));

/** The first bell without a time that Genta can read. It keeps the list from going live. */
export const withoutTime = ({ rows }: Editing) =>
  rows.find((row) => row.mistyped !== null || (row.time === null && !isBlank(row)));

/** Whether there is something to apply, or to correct first. */
export const isChanged = (editing: Editing, live: Week) =>
  withoutTime(editing) !== undefined || !sameWeek(weekOf(editing), live);

/** The picked days whose bells the user loses, because the list is empty or grew out of others. */
export const losses = (editing: Editing, live: Week) => {
  const isCleared = !hasBells(editing);
  const { origin } = editing;
  const days = editing.days.filter(
    (day) =>
      live[day].length > 0 && (isCleared || origin === null || !sameBells(live[day], origin)),
  );
  return { isEmpty: isCleared, days };
};

const change = (editing: Editing, id: number, fields: Partial<Row>): Editing => ({
  ...editing,
  rows: editing.rows.map((row) => (row.id === id ? { ...row, ...fields } : row)),
});

export const setTime = (editing: Editing, id: number, typed: string): Editing => {
  const time = parseTime(typed);
  const row = editing.rows.find((each) => each.id === id);
  if (row === undefined) return editing;
  if (time !== undefined) {
    return change(editing, id, {
      time,
      suggested: row.suggested && row.time === time,
      mistyped: null,
    });
  }
  // A new bell may wait for its time. A bell that has one cannot lose it without a word.
  return row.suggested && typed.trim() === ""
    ? change(editing, id, { time: null, mistyped: null })
    : change(editing, id, { mistyped: typed });
};

export const setName = (editing: Editing, id: number, typed: string) => {
  const name = typed.trim();
  const row = editing.rows.find((each) => each.id === id);
  // Nobody can tell two nameless bells apart, so a bell that had a name never loses it.
  return change(editing, id, { name: name === "" && row?.name !== "" ? NAMELESS : name });
};

export const setSound = (editing: Editing, id: number, sound: Row["sound"]) =>
  change(editing, id, { sound });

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
  const row = {
    id,
    time: guessTime(editing.rows),
    name: "",
    sound: null,
    suggested: true,
    mistyped: null,
  };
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
