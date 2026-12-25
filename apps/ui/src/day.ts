import { dayOn } from "@genta/desktop/bells/calendar";
import {
  addDays,
  dateOf as localDateOf,
  type LocalDate,
  type Weekday,
  weekdayOf,
} from "@genta/desktop/bells/localTime";
import type { Snapshot } from "@genta/desktop/screen/contract";
import * as Arr from "effect/Array";
import * as Order from "effect/Order";
import * as Html from "effect/ui/html/Html";

import {
  BellList,
  BellRow,
  DayTabs,
  type Other,
  otherOf,
  PLACEHOLDER,
  SENTENCE,
  type Status,
} from "./bellList.ts";
import { aboutClash, aboutFailure } from "./complaints.ts";
import { clashOf, listingOf } from "./dates.ts";
import { AppDef, AppMessage, type AppModel } from "./definition.ts";
import { Button, Footer, Icon, type Note } from "./parts.ts";
import { EditorStart } from "./placed.ts";
import {
  aboutDraft,
  draftOf,
  hasNoBells,
  isWaiting,
  liveOf,
  notYet,
  partsOf,
  type Waiting,
  waitingIn,
} from "./plan.ts";
import { isLost } from "./sounds.ts";
import type { Leftovers } from "./undated.ts";
import { DAY, dayAndTime, fullDate, quoted, weekday, WEEKDAYS } from "./words.ts";

type BellOfToday = Snapshot["today"][number];
type Ended = NonNullable<Snapshot["calendar"]["ended"]>;

export const DayPanel = Html.ref("DayPanel", "section");

/** The next date of a weekday, from today on. */
const dateOfDay = (day: Weekday, today: LocalDate) =>
  Arr.range(0, 6)
    .map((count) => addDays(today, count))
    .find((date) => weekdayOf(date) === day) ?? today;

/** What rings on a date, and the bells that a day off silences. */
const dayPlan = (snapshot: Snapshot, date: LocalDate) => {
  const plan = dayOn(liveOf(snapshot), date);
  return { ...plan, bells: plan.week[weekdayOf(date)] };
};

/** The picked weekday, or today, or the day of the next bell when today has none. */
export const shownDay = (snapshot: Snapshot, picked: Weekday | null) => {
  if (picked !== null) return picked;
  const { minute, today, next } = snapshot;
  const { bells } = dayPlan(snapshot, localDateOf(minute));
  const now = weekday(minute);
  return today.length > 0 || bells.length > 0 || next === null ? now : weekday(next.minute);
};

const noBellsYet = (snapshot: Snapshot) =>
  hasNoBells(liveOf(snapshot)) && snapshot.calendar.live.rows.length === 0;

const waitingNow = (snapshot: Snapshot) => waitingIn(liveOf(snapshot), draftOf(snapshot));

const hasLeftovers = ({ leftovers }: AppModel) =>
  leftovers.bells !== null || leftovers.dates.length > 0;

/** Whether nobody has planned anything yet. */
export const isUntouched = (model: AppModel, snapshot: Snapshot) =>
  noBellsYet(snapshot) && !isWaiting(waitingNow(snapshot)) && !hasLeftovers(model);

const HAPPENED = {
  ringing: { tone: "now", words: "Sedang berbunyi", icon: "bell" },
  rang: { tone: "past", words: null, icon: "check" },
  interrupted: { tone: "past", words: "Terhenti" },
  failed: { tone: "lost", words: "Gagal", icon: "cross" },
  missed: { tone: "lost", words: "Terlewat", icon: "cross" },
  muted: { tone: "past", words: "Senyap" },
} as const satisfies Record<Exclude<BellOfToday["status"], "coming">, Status>;

const statusOf = (
  { status, problem }: BellOfToday,
  isNext: boolean,
  { muted, volume, speaker, health }: Snapshot,
): Status => {
  if (status === "rang" && problem !== null) {
    return { ...HAPPENED.rang, words: "Memakai bel bawaan" };
  }
  if (status !== "coming") return HAPPENED[status];
  if (problem !== null) return { tone: "atRisk", words: "Belum berbunyi" };
  if (muted || volume === 0) return HAPPENED.muted;
  // `next` ignores both, and one marked bell would read as if only that one were in danger.
  if (speaker === "absent") return { tone: "atRisk", words: "Tidak akan berbunyi" };
  if (health._tag === "Failing") return { tone: "atRisk", words: "Mungkin tidak berbunyi" };
  return isNext ? { tone: "now", words: "Berikutnya" } : { tone: "plain", words: null };
};

const otherOfToday = (
  { otherSound: sound, status }: BellOfToday,
  { sounds }: Snapshot,
): Other | null =>
  // The file may still have been there when an earlier bell rang.
  sound === undefined ? null : { sound, isLost: status === "coming" && isLost(sound, sounds) };

const UNTOUCHED: Status = { tone: "past", words: null };

type SameBell = (one: Pick<BellOfToday, "time" | "name">, other: typeof one) => boolean;

const sameMinute: SameBell = (one, other) => one.time === other.time;

/** The bells without a partner in `others`. Bells can be equal, so each partner serves only one. */
const without = <B extends Pick<BellOfToday, "time" | "name">>(
  bells: ReadonlyArray<B>,
  others: ReadonlyArray<BellOfToday>,
  isSame: SameBell,
) => {
  const known = [...others];
  const rest = bells.filter((bell) => {
    const index = known.findIndex((each) => isSame(bell, each));
    if (index !== -1) known.splice(index, 1);
    return index === -1;
  });
  return { rest, known };
};

/**
 * The bells that `today` leaves out, because the user added them after their minute, or because the
 * day is off. A bell that was
 * renamed after it rang is no such bell: its minute already shows what rang, under its old name.
 */
const neverDue = (snapshot: Snapshot) => {
  const { minute, today } = snapshot;
  const { rest, known } = without(
    dayPlan(snapshot, localDateOf(minute)).bells,
    today,
    (one, other) => sameMinute(one, other) && one.name === other.name,
  );
  return without(rest, known, sameMinute).rest;
};

const todayRows = AppDef.fragment((h, snapshot: Snapshot) => {
  const { today, next, minute } = snapshot;
  // The next bell can be a week ahead and still have the time and the name of one of today.
  const isToday = next !== null && localDateOf(next.minute) === localDateOf(minute);
  const nextBell = today.find(
    ({ status, time, name }) =>
      isToday && status === "coming" && next.minute.endsWith(time) && next.name === name,
  );
  const rows = [
    ...today.map((bell) => ({
      bell,
      status: statusOf(bell, bell === nextBell, snapshot),
      other: otherOfToday(bell, snapshot),
    })),
    ...neverDue(snapshot).map((bell) => ({
      bell,
      status: UNTOUCHED,
      other: otherOf(bell, snapshot.sounds),
    })),
  ];
  return Arr.sortWith(rows, ({ bell }) => bell.time, Order.String).map(({ bell, status, other }) =>
    BellRow(h, bell, status, other),
  );
});

/** What keeps a draft from going live, or `null`. */
const aboutLeftovers = ({ leftovers: { bells, dates } }: AppModel) => {
  if (dates.length > 0) return `${dates.length} tanggal belum lengkap`;
  return bells === null ? null : `${bells.rows.length} bel belum punya hari`;
};

const aboutDraftBar = (waiting: Waiting, model: AppModel, snapshot: Snapshot): Note => {
  const { failure, leftovers } = model;
  if (failure?.about === "schedule") return { kind: "alert", words: aboutFailure(failure) };
  const clash = clashOf(listingOf(snapshot.calendar.draft, leftovers.dates).rows);
  if (clash !== null) {
    return { kind: "plain", words: aboutClash([clash[0].name, clash[1].name]) };
  }
  const unfinished = aboutLeftovers(model);
  const parts = partsOf(waiting, snapshot);
  return {
    kind: "plain",
    words:
      unfinished === null
        ? notYet(parts, aboutDraft(snapshot))
        : notYet([unfinished, ...parts], null),
  };
};

const draftBar = AppDef.fragment((h, waiting: Waiting, model: AppModel, snapshot: Snapshot) => {
  const isUnfinished = hasLeftovers(model);
  // A sound has nothing to go on with, and "Kalender" above opens the dates.
  const canResume = isUnfinished || waiting.days.length > 0 || waiting.start !== null;
  return Footer(h, {
    note: aboutDraftBar(waiting, model, snapshot),
    buttons: [
      Button(h, "quiet").on("click", AppMessage.ClickedDropDraft()).children("Buang"),
      !isUnfinished &&
        Button(h, canResume ? "plain" : "primary")
          .on("click", AppMessage.ClickedApplyDraft())
          .children("Berlakukan"),
      canResume &&
        Button(h, "primary").on("click", AppMessage.ClickedResume()).children("Lanjutkan"),
    ],
  });
});

/** Whether to offer the way back: on the day of the end, and when nobody knows the day. */
const isEndNews = ({ ended }: Leftovers, { calendar, minute }: Snapshot) =>
  calendar.ended !== null &&
  (ended === null || ended.id !== calendar.ended.id || ended.on === localDateOf(minute));

/** Says that a row ended early, with all of its days that were left. */
const endedBar = AppDef.fragment((h, ended: Ended, { failure }: AppModel, snapshot: Snapshot) => {
  const { minute, next, calendar } = snapshot;
  const { today } = calendar;
  const more = ended.to > localDateOf(minute) ? ", termasuk hari-hari berikutnya" : "";
  const after =
    today._tag === "DayOff"
      ? ` Hari ini masih libur: ${today.row.name}.`
      : next === null
        ? ""
        : ` Bel berikutnya ${dayAndTime(minute, next.minute)}.`;
  return Footer(h, {
    note:
      failure?.about === "ending" && failure.request === "UndoEnd"
        ? { kind: "alert", words: aboutFailure(failure) }
        : { kind: "plain", words: `${quoted(ended.name)} berakhir${more}.${after}`, isNews: true },
    buttons: [Button(h).on("click", AppMessage.ClickedUndoEnd()).children("Urungkan")],
  });
});

const laterBar = AppDef.fragment((h, from: LocalDate, { minute }: Snapshot) =>
  Footer(h, {
    note: {
      kind: "plain",
      words: `Jadwal baru mulai ${fullDate(from, localDateOf(minute))}.`,
    },
    buttons: [Button(h).on("click", AppMessage.ClickedLater()).children("Lihat")],
  }),
);

export const START = "Tambahkan bel, lalu pilih harinya.";

export const startButton = AppDef.fragment((h, { minute }: Snapshot, size?: "big") =>
  Button(h, "primary", size)
    .on(
      "click",
      AppMessage.ClickedEdit({
        day: weekday(minute),
        initial: EditorStart.Usual({ day: weekday(minute), add: true }),
      }),
    )
    .children(Icon(h, "plus"), "Tambah bel"),
);

/** Why another day does not ring as today does. */
const aboutDate = (snapshot: Snapshot, date: LocalDate) => {
  const today = localDateOf(snapshot.minute);
  if (date === today) return null;
  const [plan, now] = [dayPlan(snapshot, date), dayPlan(snapshot, today)];
  const { later } = snapshot.calendar.live;
  const when = date === addDays(today, 1) ? "Besok" : `${fullDate(date, today)},`;
  if (plan.dayOff !== null) return `${when} libur: ${plan.dayOff.name}.`;
  if (plan.otherBells !== null) {
    return plan.otherBells.id === now.otherBells?.id
      ? null
      : `${when} memakai ${plan.otherBells.name}.`;
  }
  if (later !== null && later.from <= date) return `${when} memakai jadwal baru.`;
  return now.otherBells === null ? null : `${when} kembali ke jadwal biasa.`;
};

/** The bells that the edit of a date begins with: those that are in force on it. */
const startOf = (snapshot: Snapshot, date: LocalDate, add: boolean) => {
  const day = weekdayOf(date);
  const { otherBells } = dayPlan(snapshot, date);
  const { later } = snapshot.calendar.live;
  if (otherBells !== null) return EditorStart.Row({ id: otherBells.id, day, add });
  if (later !== null && later.from <= date) return EditorStart.Later({ day });
  return EditorStart.Usual({ day, add });
};

/** Whether the draft still has the bells that are in force. The calendar can have dropped them. */
const isInDraft = ({ calendar: { draft } }: Snapshot, start: EditorStart) =>
  EditorStart.match(start, {
    Usual: () => true,
    Later: () => draft.later !== null,
    Row: ({ id }) => draft.rows.some((row) => row.id === id && row.bells !== null),
    Resume: () => true,
  });

/** The right side: the bells of one weekday, and what happened to those of today. */
export const dayPanel = AppDef.fragment((h, model: AppModel, snapshot: Snapshot) => {
  const { minute, sounds, calendar } = snapshot;
  const waiting = waitingNow(snapshot);
  const section = h.section
    .ref(DayPanel)
    .attrs({ "aria-label": "Jadwal", tabindex: "-1" })
    .class("flex min-w-0 flex-1 flex-col outline-none");
  const isLeft = hasLeftovers(model);
  const canEdit = waiting.days.length === 0 && !isLeft;
  const hasDraft = isWaiting(waiting) || isLeft;
  const bars = [
    calendar.ended !== null &&
      isEndNews(model.leftovers, snapshot) &&
      endedBar(h, calendar.ended, model, snapshot),
    hasDraft && draftBar(h, waiting, model, snapshot),
    !hasDraft && calendar.live.later !== null && laterBar(h, calendar.live.later.from, snapshot),
  ];
  if (noBellsYet(snapshot) && canEdit && !waiting.hasDates) {
    return section.children(
      h.div
        .class(PLACEHOLDER)
        .children(h.p.class(SENTENCE).children(START), startButton(h, snapshot)),
      bars,
    );
  }
  const today = localDateOf(minute);
  const now = weekday(minute);
  const day = shownDay(snapshot, model.picked);
  const date = dateOfDay(day, today);
  const { bells, dayOff } = dayPlan(snapshot, date);
  const rows =
    day === now
      ? todayRows(h, snapshot)
      : bells.map((bell) => BellRow(h, bell, dayOff && UNTOUCHED, otherOf(bell, sounds)));
  const daysOff = new Map(
    WEEKDAYS.flatMap((each) => {
      const off = dayPlan(snapshot, dateOfDay(each, today)).dayOff;
      return off === null ? [] : [[each, off.name] as const];
    }),
  );
  const why = aboutDate(snapshot, date);
  const isEditable = canEdit && isInDraft(snapshot, startOf(snapshot, date, false));
  const edit = (add: boolean) =>
    AppMessage.ClickedEdit({ day, initial: startOf(snapshot, date, add) });
  return section.children(
    h.div.class("mt-1 flex h-13 shrink-0 items-center pr-5 pl-7").children(
      DayTabs(h, {
        picked: day,
        now,
        daysOff,
        onPick: (picked) => AppMessage.ClickedDay({ day: picked }),
      }),
      h.div.class("ml-auto flex items-center gap-2").children(
        Button(h, "quiet")
          // Without a button beside it, its text ends where the list does.
          .class("last:-mr-3")
          .on("click", AppMessage.ClickedCalendar())
          .children("Kalender"),
        isEditable && rows.length > 0 && Button(h).on("click", edit(false)).children("Ubah"),
      ),
    ),
    why !== null && h.p.class("shrink-0 pt-1 pr-5 pb-2 pl-7 wrap-anywhere").children(why),
    rows.length > 0
      ? BellList(h, day, rows)
      : h.div
          .class(PLACEHOLDER)
          .children(
            h.p.class(SENTENCE).children(`Tidak ada bel pada hari ${DAY[day]}.`),
            isEditable && Button(h).on("click", edit(true)).children(Icon(h, "plus"), "Tambah bel"),
          ),
    bars,
  );
});
