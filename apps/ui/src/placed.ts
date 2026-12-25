import { dayOn } from "@genta/desktop/bells/calendar";
import { addDays, dateOf, LocalDate, Weekday, weekdayOf } from "@genta/desktop/bells/localTime";
import { CalendarRowId, Week, type WeekPlan } from "@genta/desktop/bells/schedule";
import type { Snapshot } from "@genta/desktop/screen/contract";
import * as Schema from "effect/Schema";
import * as UiSchema from "effect/ui/UiSchema";

import type { Requests } from "./ask.ts";
import * as Dates from "./dates.ts";
import * as Editing from "./editing.ts";
import {
  aboutToday,
  aboutWaiting,
  draftOf,
  isWaiting,
  liveOf,
  type Waiting,
  waitingIn,
} from "./plan.ts";
import { UndatedBells } from "./undated.ts";
import { dayAndMonth, daysOf, fullDate, listOf, WEEKDAYS } from "./words.ts";

/** Which bells the editor begins with. */
export const EditorStart = UiSchema.TaggedEnum({
  Usual: { day: Weekday, add: Schema.Boolean },
  /** The usual week that begins later. */
  Later: { day: Weekday },
  /** The bells of dates in the calendar. */
  Row: { id: CalendarRowId, day: Schema.NullOr(Weekday), add: Schema.Boolean },
  /** What the user left behind. */
  Resume: {},
});
export type EditorStart = typeof EditorStart.Type;

/** Where the list goes. */
const Place = UiSchema.TaggedEnum({
  Week: {
    /** The first date with the list, or `null` for today. */
    startsOn: Schema.NullOr(LocalDate),
    /** The list is the later week itself, and no copy of the present one. */
    isLater: Schema.Boolean,
  },
  Row: { id: CalendarRowId },
});

/** What the draft holds, and the bells that it has no place for. */
const Work = Schema.Struct({
  week: Week,
  listing: Dates.Listing,
  undated: Schema.NullOr(UndatedBells),
});
type Work = typeof Work.Type;

/** A list of bells in the editor, and the week that it belongs to. */
export const Placed = Schema.Struct({
  editing: Editing.Editing,
  place: Place,
  /** What the list was before the user changed it, and when it began. */
  before: Schema.Struct({ week: Week, startsOn: Schema.NullOr(LocalDate) }),
  /** The dates have no bells of their own yet, and the list is a copy of the usual ones. */
  isCopy: Schema.Boolean,
  /** The usual week and the calendar around the list. */
  week: Week,
  listing: Dates.Listing,
  /** What the draft held when the editor opened. */
  saved: Schema.Struct({
    week: Week,
    listing: Dates.Listing,
    undated: Schema.NullOr(UndatedBells),
  }),
});
export type Placed = typeof Placed.Type;

type Beginning = {
  readonly initial: EditorStart;
  readonly snapshot: Snapshot;
  readonly listing: Dates.Listing;
  readonly undated: UndatedBells | null;
};

const START_NOW = Place.Week({ startsOn: null, isLater: false });

/** The usual bells on the dates of a row, which can begin after a later week does. */
const usualFor = ({ dates }: Dates.DateRow, week: Week, { later }: Dates.Listing) =>
  dates === null ? week : dayOn({ week, calendar: { rows: [], later } }, dates.from).week;

const daysOfRow = ({ dates }: Dates.DateRow) =>
  dates === null ? WEEKDAYS : Dates.weekdaysIn(dates);

/** Goes on with a draft whose only change is a later week. */
const resumeLater = (live: WeekPlan, { from, week }: NonNullable<Dates.Listing["later"]>) => {
  const old = live.calendar.later;
  const source = old?.week ?? live.week;
  return {
    editing: Editing.sameWeek(source, week)
      ? Editing.start(week, weekdayOf(from))
      : Editing.resume(source, week),
    place: Place.Week({ startsOn: from, isLater: old !== null }),
    before: { week: source, startsOn: old?.from ?? null },
  };
};

export const begin = ({ initial, snapshot, listing, undated }: Beginning): Placed => {
  const { live, draft, calendar } = snapshot;
  const shared = { isCopy: false, listing, saved: { week: draft, listing, undated } };
  const usual = (day: Weekday): Placed => ({
    ...shared,
    editing: Editing.start(draft, day),
    place: START_NOW,
    before: { week: draft, startsOn: null },
    week: live,
  });
  const forRow = (
    id: CalendarRowId,
    toEditing: (row: Dates.DateRow, bells: Week) => Editing.Editing,
  ) => {
    const row = listing.rows.find((each) => each.id === id);
    if (row === undefined) return undefined;
    const bells = row.bells ?? usualFor(row, draft, listing);
    const editing = toEditing(row, bells);
    // A copy can fill days that have no usual bells.
    const week = row.bells ?? Editing.weekOf(editing);
    return {
      ...shared,
      editing,
      place: Place.Row({ id }),
      before: { week, startsOn: null },
      isCopy: row.bells === null,
      week: draft,
    };
  };
  const today = weekdayOf(dateOf(snapshot.minute));
  return EditorStart.match(initial, {
    Usual: ({ day }) => usual(day),
    Later: ({ day }) => {
      const { later } = listing;
      if (later === null) return usual(day);
      return {
        ...shared,
        editing: Editing.start(later.week, day),
        place: Place.Week({ startsOn: later.from, isLater: true }),
        before: { week: later.week, startsOn: later.from },
        week: draft,
      };
    },
    Row: ({ id, day }) =>
      forRow(id, (row, bells) => {
        const days = daysOfRow(row);
        if (row.bells === null) return Editing.startCopy(bells, days);
        const editing = Editing.start(bells, day ?? days[0] ?? today);
        return { ...editing, days: editing.days.filter((each) => days.includes(each)) };
      }) ?? usual(today),
    Resume: () => {
      if (undated !== null) {
        const { rowId, rows, startsOn } = undated;
        const row = rowId && forRow(rowId, (_row, bells) => Editing.resumeUndated(bells, rows));
        if (row) return row;
        return {
          ...shared,
          editing: Editing.resumeUndated(draft, rows),
          place: Place.Week({ startsOn, isLater: false }),
          before: { week: live, startsOn: null },
          week: live,
        };
      }
      const { later } = listing;
      if (later !== null && Editing.sameWeek(live, draft)) {
        return {
          ...shared,
          ...resumeLater(liveOf(snapshot), later),
          listing: { ...listing, later: calendar.live.later },
          week: draft,
        };
      }
      return {
        ...shared,
        editing: Editing.resume(live, draft),
        place: START_NOW,
        before: { week: live, startsOn: null },
        week: live,
      };
    },
  });
};

/** The week, the calendar, and the bells without a day, with the list in its place. */
export const workOf = ({ editing, place, isCopy, week, listing }: Placed) => {
  const edited = Editing.weekOf(editing);
  const rows = Editing.undatedRows(editing);
  const undated = (rowId: CalendarRowId | null, startsOn: LocalDate | null) =>
    rows.length === 0 ? null : { rows, rowId, startsOn };
  if (place._tag === "Row") {
    const { id } = place;
    const isUnused = isCopy && editing.days.length === 0;
    return {
      week,
      listing: isUnused ? listing : Dates.setBells(listing, id, edited),
      undated: undated(id, null),
    };
  }
  const { startsOn, isLater } = place;
  const waits = undated(null, startsOn);
  if (startsOn === null) {
    return {
      week: edited,
      listing: isLater ? { ...listing, later: null } : listing,
      undated: waits,
    };
  }
  // The same bells from a later date on are no change.
  const same = isLater ? null : listing.later;
  const later = Editing.sameWeek(edited, week) ? same : { from: startsOn, week: edited };
  return { week, listing: { ...listing, later }, undated: waits };
};

const sameUndated = Schema.toEquivalence(Schema.NullOr(UndatedBells));

/** Saves what differs. The page itself keeps what has no place in a draft. */
export const save = (before: Work, after: Work): Requests => {
  const [old, { calendar, unfinished }] = [Dates.split(before.listing), Dates.split(after.listing)];
  return [
    ...(Editing.sameWeek(before.week, after.week)
      ? []
      : [{ _tag: "SaveDraft", week: after.week } as const]),
    ...(Dates.sameCalendar(old.calendar, calendar)
      ? []
      : [{ _tag: "SaveCalendar", calendar } as const]),
    ...(sameUndated(before.undated, after.undated)
      ? []
      : [{ _tag: "KeepLeftovers", bells: after.undated } as const]),
    ...(Dates.sameRows(old.unfinished, unfinished)
      ? []
      : [{ _tag: "KeepLeftovers", dates: unfinished } as const]),
  ];
};

/** The weekdays that the list can apply to. A row of the calendar has only those of its dates. */
export const daysIn = ({ place, listing }: Placed) => {
  const row = place._tag === "Row" && listing.rows.find(({ id }) => id === place.id);
  return row ? daysOfRow(row) : WEEKDAYS;
};

/** Whether the user changed the list, or when it begins. */
export const isListChanged = ({ editing, place, before, isCopy }: Placed) => {
  if (Editing.isChanged(editing, before.week)) return true;
  if (place._tag === "Row") return isCopy && Editing.hasBells(editing);
  return place.isLater && place.startsOn !== before.startsOn;
};

/** The bells of other days that the list replaces or removes. */
const aboutLosses = ({ editing, before, isCopy }: Placed) => {
  const { isEmpty, days } = Editing.losses(editing, before.week);
  if (isCopy || days.length === 0) return [];
  return isEmpty
    ? [`Semua bel ${daysOf(days)} akan dihapus.`]
    : [`Bel ${daysOf(days)} akan diganti dengan daftar ini.`];
};

/** What waits beside the list, and goes live or away together with it. */
export const waitingBeside = ({ place, listing }: Placed, snapshot: Snapshot): Waiting => {
  const live = liveOf(snapshot);
  const waiting = waitingIn(live, draftOf(snapshot));
  const others = ({ rows, later }: WeekPlan["calendar"]) => ({
    rows: place._tag === "Row" ? rows.filter(({ id }) => id !== place.id) : rows,
    later: place._tag === "Row" ? later : null,
  });
  return {
    ...waiting,
    days: place._tag === "Row" ? waiting.days : [],
    start: null,
    hasDates: !Dates.sameCalendar(others(live.calendar), others(Dates.split(listing).calendar)),
  };
};

/** What the list does to the usual week, once somebody applies it. */
const aboutWeek = (
  placed: Placed,
  startsOn: LocalDate | null,
  isLater: boolean,
  snapshot: Snapshot,
) => {
  const today = dateOf(snapshot.minute);
  const { later } = placed.listing;
  const losses = aboutLosses(placed);
  const beside = waitingBeside(placed, snapshot);
  const also = isWaiting(beside) ? [aboutWaiting(beside, snapshot, true)] : [];
  if (startsOn !== null) {
    const isReplaced = !isLater && later !== null && later.from !== startsOn;
    return [
      ...losses,
      `Jadwal lama dipakai sampai ${fullDate(addDays(startsOn, -1), today)}.`,
      ...(isReplaced ? [`Jadwal baru mulai ${dayAndMonth(later.from, today)} akan diganti.`] : []),
      ...also,
    ];
  }
  if (losses.length > 0) return [...losses, ...also];
  if (Editing.isEmpty(snapshot.live)) return ["Belum berlaku.", ...also];
  if (later !== null && !isLater) {
    return [`Jadwal baru mulai ${dayAndMonth(later.from, today)} tidak ikut berubah.`, ...also];
  }
  const old = listOf([
    "Jadwal",
    ...(beside.hasDates ? ["kalender"] : []),
    ...(beside.hasSound ? ["suara"] : []),
  ]);
  return [`Belum berlaku. ${old} lama masih dipakai.`];
};

/** What the list does to the dates of a row, once somebody applies it. */
const aboutRow = (placed: Placed, id: CalendarRowId, snapshot: Snapshot) => {
  const { editing, before, isCopy, listing } = placed;
  const row = listing.rows.find((each) => each.id === id);
  if (row === undefined) return [];
  const beside = waitingBeside(placed, snapshot);
  const also = isWaiting(beside) ? [aboutWaiting(beside, snapshot, true)] : [];
  const { week, listing: next } = workOf(placed);
  const { calendar } = Dates.split(next);
  const today = aboutToday(
    liveOf(snapshot),
    { week, usualSound: snapshot.sounds.usual.draft, calendar },
    snapshot.minute,
  );
  if (next.rows.every((each) => each.id !== id || each.bells === null)) {
    const isOne = row.dates !== null && row.dates.from === row.dates.to;
    const what = `Tanpa bel, ${isOne ? "tanggal ini" : "semua tanggal ini"}`;
    if (isCopy) return [`${what} tetap libur.`];
    return [`${what} menjadi libur.`, ...(today === null ? [] : [today]), ...also];
  }
  const forgotten = isCopy ? Editing.daysAsUsual(editing, before.week, daysIn(placed)) : [];
  const said = [
    ...aboutLosses(placed),
    ...(today === null ? [] : [today]),
    ...(forgotten.length === 0 ? [] : [`${daysOf(forgotten)} masih memakai bel biasa.`]),
  ];
  if (said.length > 0) return [...said, ...also];
  return [
    isCopy
      ? "Belum berlaku. Bel hari ini tidak berubah."
      : `Belum berlaku. Hanya mengubah ${Dates.nameOf(row)}.`,
    ...also,
  ];
};

/** What the bar at the bottom says about a list that can go live. */
export const aboutList = (placed: Placed, snapshot: Snapshot) => {
  const { place } = placed;
  return Place.match(place, {
    Week: ({ startsOn, isLater }) => aboutWeek(placed, startsOn, isLater, snapshot),
    Row: ({ id }) => aboutRow(placed, id, snapshot),
  }).join(" ");
};
