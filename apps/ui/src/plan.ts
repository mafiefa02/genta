import { changeToday, type DayKind } from "@genta/desktop/bells/calendar";
import { dateOf, showTime, type Weekday } from "@genta/desktop/bells/localTime";
import { Schedule, Week, type WeekPlan } from "@genta/desktop/bells/schedule";
import type { Snapshot } from "@genta/desktop/screen/contract";
import * as Schema from "effect/Schema";

import { sameCalendar } from "./dates.ts";
import { changedDays, isEmpty, sameWeek } from "./editing.ts";
import { quote } from "./sounds.ts";
import { fullDate, someDaysOf } from "./words.ts";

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

/** Names everything that waits, for `notYet`. One thing alone gets its details. */
export const partsOf = (
  waiting: Waiting,
  { minute, sounds }: Pick<Snapshot, "minute" | "sounds">,
  isBeside = false,
) => {
  const { days, start, hasDates, hasSound } = waiting;
  const isAlone =
    !isBeside && [days.length > 0, hasDates, hasSound].filter((each) => each).length === 1;
  const from = isAlone && start !== null ? ` mulai ${fullDate(start, dateOf(minute))}` : "";
  return [
    ...(days.length > 0 ? [`bel ${someDaysOf(days)}`] : []),
    ...(hasDates ? [start === null ? "kalender" : `jadwal baru${from}`] : []),
    ...(hasSound ? [isAlone ? `suara ${quote(sounds.usual.draft)}` : "suara"] : []),
  ];
};

/**
 * The one sentence for everything that waits, on every bar. `today` is what `Berlakukan` does to
 * today, and `more` what else to know when it does nothing to today.
 */
export const notYet = (parts: ReadonlyArray<string>, today: string | null, more = "") => {
  const then = today === null ? more : `Jika diberlakukan, ${today}.`;
  return `Belum berlaku: ${parts.join(", ")}.${then === "" ? "" : ` ${then}`}`;
};

/** What a publish does to today, or `null` when nothing of today changes. */
const aboutChange = (
  { day, lost, gained, otherSound }: Snapshot["calendar"]["ifPublished"],
  before: DayKind,
  { muted, volume }: Snapshot,
) => {
  const [first] = lost;
  const [coming] = gained;
  if (day._tag !== "DayOff" && before._tag === "DayOff") {
    // No bell of a muted day rings, and none at volume 0.
    return coming === undefined || muted || volume === 0
      ? "hari ini tidak lagi libur"
      : `bel hari ini berbunyi lagi mulai ${showTime(coming.time)}`;
  }
  if (first !== undefined && coming === undefined) {
    const which = lost.length === 1 ? `bel ${showTime(first.time)}` : `${lost.length} bel`;
    return `${which} hari ini tidak akan berbunyi`;
  }
  if (first !== undefined) return "bel hari ini berubah";
  if (coming !== undefined) return "bel hari ini bertambah";
  if (otherSound.length > 0) return "suara bel hari ini berubah";
  return day._tag === "DayOff" && before._tag !== "DayOff" ? "hari ini libur" : null;
};

/** What the draft of Genta does to today. */
export const aboutDraft = (snapshot: Snapshot) =>
  aboutChange(snapshot.calendar.ifPublished, snapshot.calendar.today, snapshot);

/** The same for a plan that is not saved yet. */
export const aboutToday = (edited: WeekPlan, snapshot: Snapshot) => {
  const { minute, calendar } = snapshot;
  const change = changeToday(liveOf(snapshot), edited, { minute });
  return aboutChange(change, calendar.today, snapshot);
};
