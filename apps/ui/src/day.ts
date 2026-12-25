import { dateOf as localDateOf, showTime, type Weekday } from "@genta/desktop/bells/localTime";
import type { Bell } from "@genta/desktop/bells/schedule";
import type { Snapshot } from "@genta/desktop/screen/contract";
import * as Arr from "effect/Array";
import * as Order from "effect/Order";
import * as Html from "effect/ui/html/Html";

import { aboutFailure } from "./complaints.ts";
import { AppDef, AppMessage, type AppModel } from "./definition.ts";
import { changedDays } from "./editing.ts";
import { isEmpty } from "./now.ts";
import { Alert, Button, Footer, Icon } from "./parts.ts";
import {
  aboutWaiting,
  isLost,
  isUsualWaiting,
  nameOf,
  otherSoundOf,
  type Sound,
} from "./sounds.ts";
import { DAY, daysOf, weekday, WEEKDAYS } from "./words.ts";

type BellOfToday = Snapshot["today"][number];

export const DayPanel = Html.ref("DayPanel", "section");

/** The picked weekday, or today, or the day of the next bell when today has none. */
export const shownDay = ({ minute, today, live, next }: Snapshot, picked: Weekday | null) => {
  if (picked !== null) return picked;
  const now = weekday(minute);
  return today.length > 0 || live[now].length > 0 || next === null ? now : weekday(next.minute);
};

const TONE = {
  plain: { row: "", words: "" },
  past: { row: "text-muted-foreground", words: "" },
  now: { row: "font-semibold text-accent-text", words: "" },
  // The bell is not lost yet, so it must not look like one that is.
  atRisk: { row: "", words: "font-semibold text-alarm" },
  lost: { row: "font-semibold text-alarm", words: "" },
};

type Status = {
  readonly tone: keyof typeof TONE;
  readonly words: string | null;
  readonly icon?: "bell" | "check" | "cross";
};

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

/** The sound of a bell that differs from the others. */
type Other = { readonly sound: Sound; readonly isLost: boolean };

const otherSound = AppDef.fragment((h, other: Other) => {
  const name = `${nameOf(other.sound)}${other.isLost ? " hilang" : ""}`;
  return h.span
    .attr("title", name)
    .class(
      "inline-flex max-w-full items-center gap-1.25 align-top",
      other.isLost ? "font-medium text-warning" : "font-normal text-muted-foreground",
    )
    .children(
      Icon(h, other.isLost ? "warning" : "note", "size-3.5"),
      h.span.class("truncate").children(name),
    );
});

const row = AppDef.fragment(
  (h, bell: Pick<BellOfToday, "time" | "name">, status: Status | null, other: Other | null) => {
    const tone = TONE[status?.tone ?? "plain"];
    return h.li
      .class(
        "grid min-h-control-row grid-cols-[64px_minmax(0,1fr)_auto] items-center border-b border-muted py-1 last:border-0",
        tone.row,
      )
      .children(
        h.span.class(tone.row === "" ? "font-medium" : null).children(showTime(bell.time)),
        h.span
          .class("pr-3 wrap-anywhere")
          .children(
            other ? [h.span.class("mr-3").children(bell.name), otherSound(h, other)] : bell.name,
          ),
        h.span
          .class("flex items-center gap-1.5", tone.words)
          .children(
            status?.icon && status.icon !== "check" && Icon(h, status.icon),
            status?.words,
            status?.icon === "check" &&
              h.span
                .attrs({ role: "img", "aria-label": "Berbunyi" })
                .class("text-success")
                .children(Icon(h, "check")),
          ),
      );
  },
);

const otherOf = ({ sound }: Bell, { sounds }: Snapshot): Other | null => {
  const other = otherSoundOf(sound, sounds);
  return other === undefined ? null : { sound: other, isLost: isLost(other, sounds) };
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
 * The bells that `today` leaves out, because the user added them after their minute. A bell that was
 * renamed after it rang is no such bell: its minute already shows what rang, under its old name.
 */
const neverDue = ({ live, minute, today }: Snapshot) => {
  const { rest, known } = without(
    live[weekday(minute)],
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
      other: otherOf(bell, snapshot),
    })),
  ];
  return Arr.sortWith(rows, ({ bell }) => bell.time, Order.String).map(({ bell, status, other }) =>
    row(h, bell, status, other),
  );
});

type Waiting = {
  /** The weekdays whose bells differ from the live ones. */
  readonly days: ReadonlyArray<Weekday>;
  readonly hasSound: boolean;
};

const aboutDraft = ({ days, hasSound }: Waiting, sounds: Snapshot["sounds"]) =>
  days.length === 0
    ? aboutWaiting(sounds)
    : `Perubahan untuk ${daysOf(days)}${hasSound ? " dan suara" : ""} belum berlaku.`;

const draftBar = AppDef.fragment((h, waiting: Waiting, model: AppModel, { sounds }: Snapshot) => {
  const { failure, undated } = model;
  const hasBells = waiting.days.length > 0 || undated.length > 0;
  const note =
    undated.length > 0 ? `${undated.length} bel belum punya hari.` : aboutDraft(waiting, sounds);
  return Footer(h, {
    note:
      failure?.about === "schedule"
        ? Alert(h).children(aboutFailure(failure))
        : h.p.class("line-clamp-3 wrap-anywhere").children(note),
    buttons: [
      Button(h, "quiet").on("click", AppMessage.ClickedDropDraft()).children("Buang"),
      undated.length === 0 &&
        Button(h, hasBells ? "plain" : "primary")
          .on("click", AppMessage.ClickedApplyDraft())
          .children("Berlakukan"),
      // Without waiting bells, there is nothing to go on with.
      hasBells &&
        Button(h, "primary").on("click", AppMessage.ClickedResume()).children("Lanjutkan"),
    ],
  });
});

export const START = "Tambahkan bel, lalu pilih harinya.";

export const startButton = AppDef.fragment((h, { minute }: Snapshot, size?: "big") =>
  Button(h, "primary", size)
    .on("click", AppMessage.ClickedAdd({ day: weekday(minute) }))
    .children(Icon(h, "plus"), "Tambah bel"),
);

const placeholder = "flex flex-1 flex-col items-center justify-center gap-4 px-7 pb-14 text-center";
const sentence = "callout font-semibold text-balance";

/** The right side: the bells of one weekday, and what happened to those of today. */
export const dayPanel = AppDef.fragment((h, model: AppModel, snapshot: Snapshot) => {
  const { live, draft, minute } = snapshot;
  const waiting = { days: changedDays(live, draft), hasSound: isUsualWaiting(snapshot.sounds) };
  const section = h.section
    .ref(DayPanel)
    .attrs({ "aria-label": "Jadwal", tabindex: "-1" })
    .class("flex min-w-0 flex-1 flex-col outline-none");
  const canEdit = waiting.days.length === 0 && model.undated.length === 0;
  const bar = (!canEdit || waiting.hasSound) && draftBar(h, waiting, model, snapshot);
  if (isEmpty(live) && canEdit) {
    return section.children(
      h.div
        .class(placeholder)
        .children(h.p.class(sentence).children(START), startButton(h, snapshot)),
      bar,
    );
  }
  const now = weekday(minute);
  const day = shownDay(snapshot, model.picked);
  const rows =
    day === now
      ? todayRows(h, snapshot)
      : live[day].map((bell) => row(h, bell, null, otherOf(bell, snapshot)));
  return section.children(
    h.div.class("mt-1 flex h-13 shrink-0 items-center pr-5 pl-7").children(
      h.div
        .attrs({ role: "group", "aria-label": "Hari" })
        .class("flex gap-5.5")
        .children(
          WEEKDAYS.map((each) =>
            h.button
              .key(each)
              .attrs({
                type: "button",
                "aria-label": DAY[each],
                "aria-pressed": `${each === day}`,
                "aria-current": each === now ? "date" : undefined,
              })
              .class(
                "hit h-7 cursor-pointer border-b-2",
                each === day
                  ? "border-primary font-semibold text-accent-text"
                  : "border-transparent hover:text-foreground",
                each !== day && (each === now ? "font-semibold" : "text-muted-foreground"),
              )
              .on("click", AppMessage.ClickedDay({ day: each }))
              .children(DAY[each].slice(0, 3)),
          ),
        ),
      canEdit &&
        rows.length > 0 &&
        Button(h).class("ml-auto").on("click", AppMessage.ClickedEdit({ day })).children("Ubah"),
    ),
    rows.length > 0
      ? h.ul
          .attrs({ "aria-label": `Bel hari ${DAY[day]}`, tabindex: "0" })
          .class("min-h-0 flex-1 overflow-y-auto pt-1 pr-5 pb-3 pl-7 -outline-offset-2")
          .children(rows)
      : h.div
          .class(placeholder)
          .children(
            h.p.class(sentence).children(`Tidak ada bel pada hari ${DAY[day]}.`),
            canEdit &&
              Button(h)
                .on("click", AppMessage.ClickedAdd({ day }))
                .children(Icon(h, "plus"), "Tambah bel"),
          ),
    bar,
  );
});
