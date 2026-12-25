import {
  addDays,
  dateOf as localDateOf,
  type LocalMinute,
  showTime,
  timeOf as localTimeOf,
  type LocalDate,
  weekdayOf,
} from "@genta/desktop/bells/localTime";
import { dayOn } from "@genta/desktop/bells/calendar";
import { type CalendarRowId, soundOf } from "@genta/desktop/bells/schedule";
import type { Snapshot } from "@genta/desktop/screen/contract";
import {
  aboutBells,
  aboutFailing,
  aboutRetry,
  aboutSpeaker,
  type Complaint,
  MUTED_TODAY,
  NO_SPEAKER_NOW,
  UNREADABLE,
  VOLUME_ZERO,
} from "@genta/desktop/screen/problems";

import { aboutFailure } from "./complaints.ts";
import { isNamedByGenta } from "./dates.ts";
import { AppDef, AppMessage, type AppModel, Volume } from "./definition.ts";
import { Alert, Button, Icon } from "./parts.ts";
import { hasNoBells, liveOf } from "./plan.ts";
import { SoundMenu } from "./SoundMenu.ts";
import { aboutLost, isUsualWaiting, nameOf, quote } from "./sounds.ts";
import { countdown, DAY, dateOf, dayAndTime, timeOf, until, weekday } from "./words.ts";

const sentences = (...parts: ReadonlyArray<string | null>) =>
  parts.filter((each) => each !== null).join(" ");

/** What went wrong with the bells of today. */
const ofToday = ({ today, speaker }: Snapshot) =>
  [aboutBells(today), speaker === "absent" ? null : aboutRetry(today)].filter(
    (each) => each !== null,
  );

/** What else went wrong, except what the headline already says. */
const others = (snapshot: Snapshot, failure: AppModel["failure"]) => {
  const isMute = snapshot.speaker === "absent";
  const isSaid =
    (isMute && failure?.reason === "no-speaker") ||
    // The bars with the buttons show what went wrong with the schedule and with the way back.
    failure?.about === "schedule" ||
    (failure?.request === "UndoEnd" && snapshot.calendar.ended !== null) ||
    // Nothing went wrong.
    failure?.reason === "outdated";
  return [
    snapshot.health._tag === "Failing" && isMute ? NO_SPEAKER_NOW : null,
    failure === null || isSaid ? null : aboutFailure(failure),
  ].filter((each) => each !== null);
};

export const isTroubled = ({ contact, snapshot, failure }: AppModel) =>
  contact !== "fine" ||
  snapshot === null ||
  snapshot.health._tag === "Failing" ||
  snapshot.speaker === "absent" ||
  ofToday(snapshot).length > 0 ||
  others(snapshot, failure).length > 0;

/** The next bell, when it is one of today and nothing silences it. */
const nextToday = ({ minute, next, muted, volume }: Snapshot) =>
  next !== null && !muted && volume > 0 && localDateOf(next.minute) === localDateOf(minute)
    ? next
    : null;

const RAISE = "Naikkan volume agar bel berbunyi.";

/** Whether Genta has tried to ring a bell of this minute, and tries again. */
const isTried = (today: Snapshot["today"], minute: LocalMinute) =>
  today.some(
    ({ status, problem, time }) =>
      status === "coming" && problem !== null && time === localTimeOf(minute),
  );

const canStillRing = ({ today }: Snapshot) => today.some(({ status }) => status === "coming");

/** `Snapshot.next` looks that far. */
const NONE_AHEAD = "Tidak ada bel dalam setahun ke depan.";

const MUTED_TOO = "Hari ini juga disenyapkan.";

/** What a day off says, so that nobody takes its silence for a fault. */
const aboutDayOff = (snapshot: Snapshot, { name, to }: { name: string; to: LocalDate }) => {
  const { minute, next, volume, muted } = snapshot;
  const today = localDateOf(minute);
  const last = to > today ? `sampai ${inOneLine(until(to, today))}` : null;
  const which = isNamedByGenta(name)
    ? last && `S${last.slice(1)}.`
    : `${name}${last === null ? "" : `, ${last}`}.`;
  // At volume 0, the next bell would be silent too.
  const condition = volume === 0 ? ", jika volume dinaikkan" : "";
  const later = next
    ? `Berbunyi lagi ${dayAndTime(minute, next.minute).replace(/(?<=\d) /g, "\u00a0")}${condition}.`
    : hasNoBells(liveOf(snapshot))
      ? "Belum ada bel."
      : NONE_AHEAD;
  return [which, later, muted ? MUTED_TOO : null].filter((each) => each !== null).join("\n");
};

/**
 * What to say when no bell of today is next. `isOver` means that today has no more bells, and not
 * that something silences them.
 */
const headline = (snapshot: Snapshot) => {
  const { minute, next, muted, today, volume, calendar } = snapshot;
  if (calendar.today._tag === "DayOff") {
    const detail = aboutDayOff(snapshot, calendar.today.row);
    return { title: "Hari ini libur", detail, isOver: false };
  }
  const plan = liveOf(snapshot);
  if (hasNoBells(plan)) {
    return { title: "Belum ada bel", detail: volume === 0 ? RAISE : null, isOver: true };
  }
  const later = next && dayAndTime(minute, next.minute);
  const isMuted = muted && canStillRing(snapshot);
  if (volume === 0) {
    return {
      title: VOLUME_ZERO,
      // The line break shows below the headline, and is a space everywhere else.
      detail: isMuted ? `${RAISE}\n${MUTED_TOO}` : RAISE,
      isOver: false,
    };
  }
  if (isMuted) {
    return {
      title: MUTED_TODAY,
      detail: later === null ? NONE_AHEAD : `Berbunyi lagi ${later}.`,
      isOver: false,
    };
  }
  const { week } = dayOn(plan, localDateOf(minute));
  const hasBells = today.length > 0 || week[weekday(minute)].length > 0;
  return {
    title: hasBells ? "Bel hari\u00a0ini selesai" : "Tidak ada bel hari ini",
    detail: later === null ? NONE_AHEAD : `Berikutnya ${later}.`,
    isOver: true,
  };
};

/** A date on two lines reads as a number and a stray month. */
const inOneLine = (date: string) => date.replaceAll(" ", "\u00a0");

type Note = {
  readonly when: string;
  readonly name: string;
  readonly until: string;
  /** Ends the row of today that the line is about. */
  readonly ends?: CalendarRowId;
};

/** What is special about today when the headline does not say it, and about the days that follow. */
const notesOf = (snapshot: Snapshot, isHeadlineHidden: boolean): ReadonlyArray<Note> => {
  const { minute, calendar } = snapshot;
  const { today, tomorrow, live } = calendar;
  const date = localDateOf(minute);
  const next = addDays(date, 1);
  const notes: Array<Note> = [];
  if (today._tag === "OtherBells") {
    const { id, name, to } = today.row;
    const last = today.isLastDay ? ", hari terakhir" : ` sampai ${inOneLine(until(to, date))}`;
    notes.push({ when: "", name, until: last, ends: id });
    if (today.isLastDay && tomorrow._tag === "Usual") {
      const isNew = live.later?.from === next;
      const follows = isNew ? "Besok mulai jadwal baru" : "Besok kembali ke jadwal biasa";
      return [...notes, { when: follows, name: "", until: "" }];
    }
  }
  if (today._tag === "DayOff" && isHeadlineHidden) {
    const { name, to } = today.row;
    const last = today.isLastDay ? "" : `, sampai ${inOneLine(until(to, date))}`;
    notes.push({ when: "Hari ini libur: ", name, until: last });
  }
  // The rows are in the order of their first dates.
  const coming = live.rows.find(({ from }) => date < from && from < addDays(date, 7));
  if (coming !== undefined) {
    const day = coming.from === next ? "Besok" : DAY[weekdayOf(coming.from)];
    const when = `${day} ${coming.bells === null ? "libur:" : "mulai"} `;
    notes.push({ when, name: coming.name, until: "" });
  }
  return notes;
};

const trouble = ({ contact, snapshot }: AppModel) => {
  if (contact === "lost") {
    return {
      title: "Genta tidak menjawab",
      detail: "Bel mungkin tidak berbunyi. Tutup jendela ini, lalu buka lagi.",
      why: null,
    };
  }
  if (contact === "unreadable") return { ...UNREADABLE, why: null };
  if (snapshot?.health._tag === "Failing") {
    return { ...aboutFailing(snapshot.health.since), why: snapshot.health.why };
  }
  if (snapshot?.speaker === "absent") {
    return {
      ...aboutSpeaker(snapshot.today, nextToday(snapshot)?.minute ?? null),
      why: null,
    };
  }
  return null;
};

export const clock = AppDef.fragment((h, minute: Snapshot["minute"]) =>
  h.p
    .class("flex justify-between gap-2 text-sm text-muted-foreground")
    .children(h.span(dateOf(minute)), h.span(timeOf(minute))),
);

export const ringButton = AppDef.fragment((h, { sounding, speaker, volume, sounds }: Snapshot) =>
  // A bell can come due just before the click, and this one must not cut it. The key gives it an
  // element of its own: the sound can end during the click, which must not ring the bell then.
  sounds.heard !== null
    ? Button(h, "primary")
        .key("stop-hearing")
        .on("click", AppMessage.ClickedStopHearing())
        .children(Icon(h, "stop"), "Hentikan suara")
    : sounding
      ? Button(h, "primary")
          .on("click", AppMessage.ClickedStop())
          .children(Icon(h, "stop"), "Hentikan bel")
      : Button(h)
          .disabled(speaker === "absent" || volume === 0)
          .on("click", AppMessage.ClickedRing())
          .children(Icon(h, "bell"), "Bunyikan bel"),
);

/** Ends a day off with all of its days that are left, so it names them before the click. */
const endButton = AppDef.fragment((h, { minute, calendar: { today: kind } }: Snapshot) => {
  if (kind._tag !== "DayOff") return null;
  const { id, to } = kind.row;
  const [today, tomorrow] = [localDateOf(minute), addDays(localDateOf(minute), 1)];
  const last = to === tomorrow ? "" : ` sampai ${until(to, today)}`;
  const hasMore = to > today;
  return h.div.class("grid").children(
    Button(h)
      .attr("aria-describedby", hasMore ? "end-note" : undefined)
      .on("click", AppMessage.ClickedEnd({ id }))
      .children(Icon(h, "soundOn"), "Akhiri libur sekarang"),
    hasMore &&
      h.p
        .id("end-note")
        .class("mt-1 text-center text-sm text-muted-foreground")
        .children(`Termasuk besok${last}.`),
  );
});

/** The sound of every bell that has no other one. A new one waits, so it must not look live. */
const usualSound = AppDef.fragment((h, snapshot: Snapshot) => {
  const { sounds } = snapshot;
  return h.div.children(
    isUsualWaiting(sounds) &&
      h.p
        .id("usual-note")
        .attr("title", `Bel masih memakai ${quote(sounds.usual.live)}.`)
        .class("mt-1 text-sm text-muted-foreground")
        .children("Belum berlaku."),
    h.div.class("flex h-8 items-center gap-2.5 text-muted-foreground").children(
      h.span.attr("aria-hidden", "true").children("Suara"),
      SoundMenu(h, {
        key: "usual",
        props: { snapshot, bell: null },
        onEmit: {
          Took: ({ sound }) => AppMessage.TookUsual({ sound: soundOf(sound, null) }),
        },
      }),
    ),
  );
});

/** The bells still ring, so this is calmer than an alert. */
const lostSounds = AppDef.fragment((h, snapshot: Snapshot) =>
  aboutLost(snapshot).map(({ title, detail }) =>
    h.p
      .key(title)
      .attr("role", "status")
      .class("mt-5 text-pretty wrap-anywhere")
      .children(h.span.class("block font-semibold text-warning").children(title), " ", detail),
  ),
);

const readVolume = (value: string) => Volume.make(Number(value));

type Slider = {
  /** Where the user holds the slider, before Genta has taken it over. */
  readonly held: Volume | null;
  readonly saved: Volume;
  /** Whether the headline already says what volume 0 does. */
  readonly isSaid: boolean;
};

export const volumeSlider = AppDef.fragment((h, { held, saved, isSaid }: Slider) => {
  const volume = held ?? saved;
  const hasNote = saved === 0 && !isSaid;
  return h.div.children(
    hasNote &&
      h.p
        .id("volume-note")
        .class("mt-1 text-sm whitespace-nowrap text-muted-foreground")
        .children(RAISE),
    h.label.class("flex h-8 items-center gap-2.5 text-muted-foreground").children(
      "Volume",
      h.input
        .attrs({
          type: "range",
          min: "0",
          max: "100",
          "aria-valuetext": `${volume}%`,
          "aria-describedby": hasNote ? "volume-note" : undefined,
        })
        .class("volume")
        .style({ "--volume": `${volume}%` })
        .value(String(volume))
        .on("input", ({ value }) => AppMessage.MovedVolume({ volume: readVolume(value) }))
        .on("change", ({ value }) => AppMessage.ReleasedVolume({ volume: readVolume(value) })),
    ),
  );
});

const troublePanel = AppDef.fragment((h, model: AppModel) => {
  const problem = trouble(model);
  return (
    problem &&
    h.div
      .attr("role", "alert")
      .children(
        h.div
          .class("mb-2.5 grid justify-items-center text-alarm")
          .children(Icon(h, "warning", "size-7")),
        h.h1.class("headline text-alarm").children(problem.title),
        h.p.class("mt-2.5").children(problem.detail),
        problem.why !== null &&
          h.details
            .class("mt-2.5 text-sm text-muted-foreground")
            .children(
              h.summary.class("cursor-pointer").children("Rincian"),
              h.p.class("mt-1 whitespace-pre-line wrap-anywhere").children(problem.why),
            ),
      )
  );
});

const complaint = AppDef.fragment((h, { title, detail }: Complaint) =>
  h.p
    .key(title)
    .attr("role", "alert")
    .class("text-pretty wrap-anywhere")
    .children(h.span.class("block text-lg font-semibold text-alarm").children(title), " ", detail),
);

/** Spans the panel, so a bell that stayed silent stands out before the next one does. */
const band = "-mx-5 grid justify-items-center gap-3 bg-alarm-surface px-5 text-center";

const soundingNow = AppDef.fragment((h, snapshot: Snapshot) => {
  const { heard } = snapshot.sounds;
  const bell = snapshot.today.find(({ status }) => status === "ringing");
  const next = nextToday(snapshot);
  const { title, detail, isOver } = headline(snapshot);
  // Below the warning of another bell there is only room for what the list does not say.
  const hasRoom = ofToday(snapshot).length === 0;
  const nextOne = next && hasRoom ? `Berikutnya ${next.name}, ${timeOf(next.minute)}.` : "";
  const after = next ? nextOne : sentences(isOver ? null : `${title}.`, detail);
  return [
    hasRoom &&
      h.div
        .class("mb-2.5 grid justify-items-center text-accent-text")
        .children(Icon(h, heard === null ? "bell" : "soundOn", "size-7")),
    h.h1
      .class("line-clamp-5 headline wrap-anywhere")
      .children(heard === null ? "Bel sedang berbunyi" : `${nameOf(heard.sound)} sedang diputar`),
    bell !== undefined &&
      h.p
        .class("mt-2 line-clamp-4 text-lg font-medium text-balance wrap-anywhere")
        .children(`${bell.name}, ${showTime(bell.time)}`),
    after !== "" &&
      h.p
        .class("mt-3 line-clamp-3 text-sm text-pretty wrap-anywhere text-muted-foreground")
        .children(after),
  ];
});

/** The loss of a day without further bells takes the place of the calm "Bel hari ini selesai". */
const lossOfDay = (snapshot: Snapshot) =>
  !snapshot.sounding && nextToday(snapshot) === null && headline(snapshot).isOver
    ? aboutBells(snapshot.today)
    : null;

const silentBells = AppDef.fragment((h, model: AppModel, snapshot: Snapshot) => {
  const silent = ofToday(snapshot);
  if (silent.length === 0 || trouble(model) || lossOfDay(snapshot)) return null;
  return h.div.class(band, "mt-2 py-3").children(
    h.div.class("text-alarm").children(Icon(h, "warning", "size-5")),
    silent.map((each) => complaint(h, each)),
  );
});

/** Nothing went wrong, but the click did not do what it said. */
const outdated = AppDef.fragment(
  (h, { failure }: AppModel) =>
    failure?.reason === "outdated" &&
    h.p
      .attr("role", "status")
      .class("mt-5 text-pretty text-muted-foreground")
      .children(aboutFailure(failure)),
);

/** The lines below the clock about dates. */
const dateNotes = AppDef.fragment((h, model: AppModel, snapshot: Snapshot) => {
  const notes = notesOf(snapshot, trouble(model) !== null);
  // The time below holds the middle of the panel, and a line above it must not move it. Below more
  // words there is no room for that.
  const isCalm =
    trouble(model) === null &&
    !snapshot.sounding &&
    ofToday(snapshot).length +
      others(snapshot, model.failure).length +
      aboutLost(snapshot).length ===
      0;
  return (
    notes.length > 0 &&
    h.div.class("relative top-1 shrink-0 text-sm", isCalm ? "h-0" : "pb-2").children(
      notes.map(({ when, name, until: last, ends }) =>
        h.p.key(`${when}${name}`).children(
          when,
          // A long name takes one line, so what follows it stays in sight.
          h.span
            .attr("title", name)
            .class("inline-block max-w-full truncate align-bottom")
            .children(name),
          last,
          ends !== undefined && [
            " ",
            h.button
              .attrs({ type: "button", "aria-label": `Akhiri sekarang: ${name}` })
              .class(
                "hit cursor-pointer font-medium text-accent-text underline-offset-3 hover:underline",
              )
              .on("click", AppMessage.ClickedEnd({ id: ends }))
              .children("Akhiri sekarang"),
          ],
        ),
      ),
    )
  );
});

const middle = AppDef.fragment((h, model: AppModel, snapshot: Snapshot) => {
  const alerts = [
    ...others(snapshot, model.failure).map((text) =>
      Alert(h).key(text).class("mt-5").children(text),
    ),
    outdated(h, model),
  ].filter((each) => each !== false);
  const lost = lostSounds(h, snapshot);
  const centered = h.div.class("flex flex-1 flex-col justify-center py-3 text-center");
  if (trouble(model)) {
    return centered.children(
      troublePanel(h, model),
      ofToday(snapshot).map(({ title, detail }) =>
        Alert(h).key(title).class("mt-5").children(`${title} ${detail}`),
      ),
      alerts,
    );
  }
  if (snapshot.sounding) return centered.children(soundingNow(h, snapshot), alerts);
  const next = nextToday(snapshot);
  if (next !== null) {
    const isRetried = isTried(snapshot.today, next.minute);
    // The time holds the middle, so a name on two lines never moves it.
    return h.div
      .class(
        "grid flex-1 text-center",
        alerts.length + lost.length === 0 ? "grid-rows-[1fr_auto_1fr] pb-2" : "content-center",
      )
      .children(
        h.p
          .class("line-clamp-4 self-end text-lg font-medium text-balance wrap-anywhere")
          .children(next.name),
        h.h1.class("mt-0.5 mb-1.5 text-5xl").children(timeOf(next.minute)),
        h.div(
          h.p
            .class("callout font-semibold", isRetried ? "text-alarm" : "text-accent-text")
            .children(isRetried ? "Belum berbunyi" : countdown(snapshot.minute, next.minute)),
          alerts,
          lost,
        ),
      );
  }
  const { title, detail } = headline(snapshot);
  const loss = lossOfDay(snapshot);
  if (loss !== null) {
    return centered.children(
      h.div
        .class(band, "py-5")
        .children(
          h.div.class("text-alarm").children(Icon(h, "warning", "size-7")),
          h.h1.class("headline").children(loss.headline),
          h.p.attr("role", "alert").class("text-pretty").children(`${loss.title} ${loss.detail}`),
        ),
      h.p.class("mt-5 text-balance").children(sentences(`${title}.`, detail)),
      alerts,
      lost,
    );
  }
  return centered.children(
    h.h1.class("headline").children(title),
    detail !== null && h.p.class("mt-2.5 whitespace-pre-line wrap-anywhere").children(detail),
    alerts,
    lost,
  );
});

const panel = "flex flex-col overflow-y-auto p-5";

/** The left side: what happens next, or what is wrong. */
export const nowPanel = AppDef.fragment((h, model: AppModel, snapshot: Snapshot) =>
  h.section
    .attr("aria-label", "Sekarang")
    .class(
      panel,
      "w-62 shrink-0 border-r border-border",
      trouble(model) ? "bg-alarm-surface" : "bg-sidebar",
    )
    .children(
      clock(h, snapshot.minute),
      dateNotes(h, model, snapshot),
      // Only this part scrolls, so the button that stops a bell is always in reach.
      h.div
        .class("-mx-5 flex min-h-0 flex-1 flex-col overflow-y-auto px-5")
        .children(silentBells(h, model, snapshot), middle(h, model, snapshot)),
      h.div.class("grid grid-cols-1 gap-2").children(
        ringButton(h, snapshot),
        endButton(h, snapshot),
        canStillRing(snapshot) &&
          Button(h)
            .on("click", AppMessage.ClickedMute({ muted: !snapshot.muted }))
            .children(
              Icon(h, snapshot.muted ? "soundOn" : "soundOff"),
              snapshot.muted ? "Batalkan senyap" : "Senyapkan hari ini",
            ),
        usualSound(h, snapshot),
        volumeSlider(h, {
          held: model.volume,
          saved: snapshot.volume,
          isSaid: trouble(model) === null,
        }),
      ),
    ),
);

/** Genta says nothing that is still true, so only the problem shows. */
export const blindPanel = AppDef.fragment((h, model: AppModel) =>
  h.section
    .class(
      panel,
      "justify-center bg-alarm-surface text-center",
      model.task === null ? "flex-1" : "w-62 shrink-0 border-r border-border",
    )
    .children(troublePanel(h, model)),
);
