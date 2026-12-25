import { dateOf as localDateOf } from "@genta/desktop/bells/localTime";
import type { Snapshot } from "@genta/desktop/screen/contract";
import * as DateTime from "effect/DateTime";

import { aboutFailure, aboutRetry, aboutToday } from "./complaints.ts";
import { AppDef, AppMessage, type AppModel, Volume } from "./definition.ts";
import { Alert, Button, Icon } from "./parts.ts";
import { countdown, dateOf, dayAndTime, timeOf, WEEKDAYS } from "./words.ts";

export const isEmpty = (week: Snapshot["live"]) => WEEKDAYS.every((day) => week[day].length === 0);

/** Everything that went wrong, except what the headline already says. */
const complaints = (snapshot: Snapshot, failure: AppModel["failure"]) => {
  const isMute = snapshot.speaker === "absent";
  const isSaid = isMute && failure?.reason === "no-speaker";
  return [
    snapshot.health._tag === "Failing" && isMute ? "Pengeras suara tidak ditemukan." : null,
    aboutToday(snapshot.today),
    isMute ? null : aboutRetry(snapshot.today),
    // The bar with the buttons shows what went wrong with the schedule.
    failure === null || failure.about === "schedule" || isSaid ? null : aboutFailure(failure),
  ].filter((each) => each !== null);
};

export const isTroubled = ({ contact, snapshot, failure }: AppModel) =>
  contact !== "fine" ||
  snapshot === null ||
  snapshot.health._tag === "Failing" ||
  snapshot.speaker === "absent" ||
  complaints(snapshot, failure).length > 0;

const nextToday = ({ minute, next }: Snapshot) =>
  next !== null && localDateOf(next.minute) === localDateOf(minute) ? next : null;

const canStillRing = ({ today }: Snapshot) => today.some(({ status }) => status === "coming");

const headline = (snapshot: Snapshot) => {
  const { minute, next, live, muted, today } = snapshot;
  if (isEmpty(live)) return { title: "Belum ada bel", detail: null };
  const later = next && dayAndTime(minute, next.minute);
  if (muted && canStillRing(snapshot)) {
    return { title: "Disenyapkan hari ini", detail: later && `Berbunyi lagi ${later}.` };
  }
  return {
    title: today.length > 0 ? "Bel hari ini selesai" : "Tidak ada bel hari ini",
    detail: later && `Berikutnya ${later}.`,
  };
};

const trouble = ({ contact, snapshot }: AppModel) => {
  if (contact === "lost") {
    return {
      title: "Genta tidak menjawab",
      detail: "Bel mungkin tidak berbunyi. Tutup jendela ini, lalu buka lagi.",
      why: null,
    };
  }
  if (contact === "unreadable") {
    return {
      title: "Jadwal tidak dapat dibaca",
      detail: "Bel mungkin tidak berbunyi. Jika berlanjut, mulai ulang komputer ini.",
      why: null,
    };
  }
  if (snapshot?.health._tag === "Failing") {
    const since = DateTime.formatLocal(snapshot.health.since, {
      locale: "id-ID",
      day: "numeric",
      month: "long",
      hour: "2-digit",
      minute: "2-digit",
    });
    return {
      title: "Genta bermasalah",
      detail: `Bel mungkin tidak berbunyi sejak ${since}. Jika berlanjut, mulai ulang komputer ini.`,
      why: snapshot.health.why,
    };
  }
  if (snapshot?.speaker === "absent") {
    const next = nextToday(snapshot);
    return {
      title: "Pengeras suara tidak ditemukan",
      detail: `${next ? `Bel ${timeOf(next.minute)}` : "Bel"} tidak akan berbunyi. Sambungkan pengeras suara ke komputer ini.`,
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

export const ringButton = AppDef.fragment((h, { sounding, speaker }: Snapshot) =>
  sounding
    ? Button(h).on("click", AppMessage.ClickedStop()).children(Icon(h, "stop"), "Hentikan bel")
    : Button(h)
        .disabled(speaker === "absent")
        .on("click", AppMessage.ClickedRing())
        .children(Icon(h, "bell"), "Bunyikan bel"),
);

const readVolume = (value: string) => Volume.make(Number(value));

export const volumeSlider = AppDef.fragment((h, volume: Volume) => {
  return h.label.class("flex h-8 items-center gap-2.5 text-muted-foreground").children(
    "Volume",
    h.input
      .attrs({ type: "range", min: "0", max: "100", "aria-valuetext": `${volume}%` })
      .class("volume")
      .style({ "--volume": `${volume}%` })
      .value(String(volume))
      .on("input", ({ value }) => AppMessage.MovedVolume({ volume: readVolume(value) }))
      .on("change", ({ value }) => AppMessage.ReleasedVolume({ volume: readVolume(value) })),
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

const middle = AppDef.fragment((h, model: AppModel, snapshot: Snapshot) => {
  const next = snapshot.muted || trouble(model) ? null : nextToday(snapshot);
  const alerts = complaints(snapshot, model.failure).map((text) =>
    Alert(h).key(text).class("mt-5").children(text),
  );
  if (next !== null) {
    // The time holds the middle, so a name on two lines never moves it.
    return h.div
      .class(
        "grid flex-1 text-center",
        alerts.length === 0 ? "grid-rows-[1fr_auto_1fr] pb-2" : "content-center",
      )
      .children(
        h.p
          .class("line-clamp-4 self-end text-lg font-medium text-balance wrap-anywhere")
          .children(next.name),
        h.h1.class("mt-0.5 mb-1.5 text-5xl").children(timeOf(next.minute)),
        h.div(
          h.p
            .class("callout font-semibold text-accent-text")
            .children(countdown(snapshot.minute, next.minute)),
          alerts,
        ),
      );
  }
  const calm = headline(snapshot);
  return h.div
    .class("flex flex-1 flex-col justify-center text-center")
    .children(
      troublePanel(h, model) ?? [
        h.h1.class("headline").children(calm.title),
        calm.detail !== null && h.p.class("mt-2.5").children(calm.detail),
      ],
      alerts,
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
      middle(h, model, snapshot),
      h.div.class("grid gap-2").children(
        ringButton(h, snapshot),
        canStillRing(snapshot) &&
          Button(h)
            .on("click", AppMessage.ClickedMute({ muted: !snapshot.muted }))
            .children(
              Icon(h, snapshot.muted ? "soundOn" : "soundOff"),
              snapshot.muted ? "Batalkan senyap" : "Senyapkan hari ini",
            ),
        volumeSlider(h, model.volume ?? snapshot.volume),
      ),
    ),
);

/** Genta says nothing that is still true, so only the problem shows. */
export const blindPanel = AppDef.fragment((h, model: AppModel) =>
  h.section
    .class(
      panel,
      "justify-center bg-alarm-surface text-center",
      model.editor === null ? "flex-1" : "w-62 shrink-0 border-r border-border",
    )
    .children(troublePanel(h, model)),
);
