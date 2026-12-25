import { changeToday, type DayKind } from "@genta/desktop/bells/calendar";
import { dateOf, type LocalMinute, showTime, type Weekday } from "@genta/desktop/bells/localTime";
import { Schedule, Week, type WeekPlan } from "@genta/desktop/bells/schedule";
import type { Snapshot } from "@genta/desktop/screen/contract";
import * as Schema from "effect/Schema";

import { sameCalendar } from "./dates.ts";
import { changedDays, isEmpty, sameWeek } from "./editing.ts";
import { quote } from "./sounds.ts";
import { daysOf, fullDate, listOf } from "./words.ts";

/** Everything that a publish makes live, together. */
export const Plan = Schema.Struct({
  week: Week,
  usualSound: Schedule.fields.sound,
  calendar: Schedule.fields.calendar,
});

export const liveOf = ({ live, sounds, calendar }: Snapshot): WeekPlan => ({
  week: live,
  usualSound: sounds.usual.live,
  calendar: calendar.live,
});

export const draftOf = ({ draft, sounds, calendar }: Snapshot): WeekPlan => ({
  week: draft,
  usualSound: sounds.usual.draft,
  calendar: calendar.draft,
});

export const samePlan = (one: WeekPlan, other: WeekPlan) =>
  sameWeek(one.week, other.week) &&
  one.usualSound === other.usualSound &&
  sameCalendar(one.calendar, other.calendar);

/** Whether no date at all has a bell. The usual week can be empty while a row has bells. */
export const hasNoBells = ({ week, calendar: { rows, later } }: WeekPlan) =>
  isEmpty(week) &&
  rows.every(({ bells }) => bells === null) &&
  (later === null || isEmpty(later.week));

/** What of a draft waits for `Berlakukan`. */
export type Waiting = {
  /** The weekdays whose usual bells differ from the live ones. */
  readonly days: ReadonlyArray<Weekday>;
  /** The date of a new usual week, when nothing else of the calendar waits. */
  readonly start: NonNullable<WeekPlan["calendar"]["later"]>["from"] | null;
  readonly hasDates: boolean;
  readonly hasSound: boolean;
};

export const waitingIn = (live: WeekPlan, draft: WeekPlan): Waiting => {
  const [before, after] = [live.calendar, draft.calendar];
  const hasDates = !sameCalendar(before, after);
  const isStart = hasDates && sameCalendar({ ...before, later: after.later }, after);
  return {
    days: changedDays(live.week, draft.week),
    start: isStart ? (after.later?.from ?? null) : null,
    hasDates,
    hasSound: live.usualSound !== draft.usualSound,
  };
};

export const isWaiting = ({ days, hasDates, hasSound }: Waiting) =>
  days.length > 0 || hasDates || hasSound;

/** Names everything that waits. `isAlso` puts it behind a sentence about another change. */
export const aboutWaiting = (
  { days, start, hasDates, hasSound }: Waiting,
  { minute, sounds }: Pick<Snapshot, "minute" | "sounds">,
  isAlso = false,
) => {
  const notYet = isAlso ? "juga belum berlaku." : "belum berlaku.";
  if (days.length === 0 && !hasDates) return `Suara ${quote(sounds.usual.draft)} ${notYet}`;
  if (days.length === 0 && start !== null && !hasSound) {
    return `Jadwal baru mulai ${fullDate(start, dateOf(minute))} ${notYet}`;
  }
  const what = [
    ...(days.length > 0 ? [`untuk ${daysOf(days)}`] : []),
    ...(hasDates ? ["kalender"] : []),
    ...(hasSound ? ["suara"] : []),
  ];
  return `Perubahan ${listOf(what)} ${notYet}`;
};

/** What a publish does to today, or `null` when nothing of today changes. */
export const aboutChange = (
  { day, lost, gained, otherSound }: Snapshot["calendar"]["ifPublished"],
  before: DayKind,
) => {
  const [first] = lost;
  const [coming] = gained;
  if (day._tag === "DayOff" && before._tag !== "DayOff") {
    if (first === undefined) return "Hari ini akan libur.";
    const others = lost.length > 1 ? `, juga ${lost.length - 1} bel sesudahnya` : "";
    return `Bel ${showTime(first.time)} hari ini tidak akan berbunyi${others}.`;
  }
  if (day._tag !== "DayOff" && before._tag === "DayOff") {
    const next = coming === undefined ? "" : ` Bel ${showTime(coming.time)} akan berbunyi.`;
    return `Hari ini tidak lagi libur.${next}`;
  }
  return lost.length + gained.length + otherSound.length > 0 ? "Bel hari ini akan berubah." : null;
};

/** The same for a plan that is not saved yet. */
export const aboutToday = (live: WeekPlan, edited: WeekPlan, minute: LocalMinute) =>
  aboutChange(changeToday(live, edited, { minute }), changeToday(live, live, { minute }).day);
