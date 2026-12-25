import * as DateTime from "effect/DateTime";

import { type LocalMinute, showTime, timeOf } from "../bells/localTime.ts";
import type { Snapshot } from "./contract.ts";

// The screen, the tray, and the notifications all take their sentences from here, so nobody reads
// two versions of one fact. The page of the window imports this file, so it follows the rule at the
// top of contract.ts.

type BellOfToday = Pick<Snapshot["today"][number], "time" | "status" | "problem">;
type Problem = NonNullable<BellOfToday["problem"]>;

/** What went wrong, and then why and what follows from it. */
export type Complaint = { readonly title: string; readonly detail: string };

const SPEAKER_GONE = "Pengeras suara tidak ditemukan";
const NO_SPEAKER = `${SPEAKER_GONE}.`;
export const BROKEN_FILE = "Berkas suaranya rusak atau hilang.";
export const BROKEN_PLAYER = "Pemutar suara bermasalah.";

// Another sound that cannot play is replaced by the bell that ships with Genta, so a bell stays
// silent for this reason only when Genta's own file is broken.
export const REINSTALL = "Pasang ulang Genta.";
export const NEXT_IS_TRIED = "Bel berikutnya tetap akan dicoba.";
const RESTART = "Jika berlanjut, mulai ulang komputer ini.";

export const NO_SPEAKER_NOW = `${NO_SPEAKER} Sambungkan pengeras suara.`;

const atThatTime = (sentence: string) => sentence.replace(".", " saat itu.");

const WHY = {
  // The speaker can be back by now. If it is not, the whole panel says so.
  "no-speaker": atThatTime(NO_SPEAKER),
  "sound-unplayable": `${atThatTime(BROKEN_FILE)} ${REINSTALL}`,
  "player-failed": `${atThatTime(BROKEN_PLAYER)} ${NEXT_IS_TRIED}`,
} as const satisfies Record<Problem, string>;

const why = ({ status, problem }: BellOfToday) => {
  if (problem !== null) return WHY[problem];
  return status === "missed"
    ? "Komputer atau Genta tidak siap saat itu."
    : "Suaranya tidak terdengar sampai selesai.";
};

/** Whether the bell stayed silent against the will of the user. */
export const isLost = ({ status }: Pick<BellOfToday, "status">) =>
  status === "missed" || status === "failed";

/** What went wrong with these bells of a day, and a headline for when the day is over. */
export const aboutBells = (
  bells: ReadonlyArray<BellOfToday>,
): (Complaint & { readonly headline: string }) | null => {
  const silent = bells.filter(isLost);
  const last = silent.at(-1);
  if (last === undefined) return null;
  const count = silent.length;
  const time = showTime(last.time);
  const detail = why(last);
  const isAll = (status: BellOfToday["status"]) => silent.every((bell) => bell.status === status);
  const happened = isAll("missed")
    ? "terlewat"
    : isAll("failed")
      ? "gagal berbunyi"
      : "tidak berbunyi semestinya";
  return {
    headline: `${count} bel ${happened} hari\u00a0ini`,
    title:
      count > 1
        ? `${count} bel tidak berbunyi semestinya, terakhir ${time}.`
        : `Bel ${time} ${happened}.`,
    detail,
  };
};

const STILL_SILENT = {
  "no-speaker": NO_SPEAKER_NOW,
  "sound-unplayable": BROKEN_FILE,
  "player-failed": BROKEN_PLAYER,
} as const satisfies Record<Problem, string>;

/** A bell that Genta still tries to ring within its minute. */
export const aboutRetry = (today: ReadonlyArray<BellOfToday>): Complaint | null => {
  const bell = today.find(({ status, problem }) => status === "coming" && problem !== null);
  return bell === undefined || bell.problem === null
    ? null
    : {
        title: `Bel ${showTime(bell.time)} belum berbunyi.`,
        detail: `${STILL_SILENT[bell.problem]} Genta masih mencoba.`,
      };
};

/** The speaker is gone. `atRisk` is the next bell, when it is near enough to name it. */
export const aboutSpeaker = (
  today: ReadonlyArray<BellOfToday>,
  atRisk: LocalMinute | null,
): Complaint => {
  // Genta still rings this one when the speaker is back within the minute.
  const bell =
    aboutRetry(today)?.title ?? (atRisk && `Bel ${showTime(timeOf(atRisk))} tidak akan berbunyi.`);
  const connect = "Sambungkan pengeras suara ke komputer ini.";
  return { title: SPEAKER_GONE, detail: bell === null ? connect : `${bell} ${connect}` };
};

/** Genta cannot read its own database. */
export const UNREADABLE: Complaint = {
  title: "Jadwal tidak dapat dibaca",
  detail: `Bel mungkin tidak berbunyi. ${RESTART}`,
};

/** The engine has been failing since then. */
export const aboutFailing = (since: DateTime.DateTime): Complaint => {
  const start = DateTime.formatLocal(since, {
    locale: "id-ID",
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
  });
  return {
    title: "Genta bermasalah",
    detail: `Bel mungkin tidak berbunyi sejak ${start}. ${RESTART}`,
  };
};

/** The bells cannot be opened at all. The tray says it, and `explainNoBells` in a dialog. */
export const NO_BELLS: Complaint = {
  title: "Genta tidak dapat membunyikan bel.",
  detail: "Data bel tidak dapat dibuka, sehingga tidak ada bel yang akan berbunyi.",
};

// Nothing is wrong here, and the user wanted it so. `now.ts` of the screen says the same.
export const MUTED_TODAY = "Disenyapkan hari ini";
export const VOLUME_ZERO = "Volume 0, bel senyap";

/** Why no scheduled bell sounds, when the user chose that. Like the screen, it names the volume first. */
export const aboutSilence = ({ muted, volume }: Pick<Snapshot, "muted" | "volume">) =>
  volume === 0 ? VOLUME_ZERO : muted ? MUTED_TODAY : null;

/** What the tray shows. `icon` is also the name of the picture. */
export type TrayState =
  | { readonly icon: "working" }
  | { readonly icon: "silent"; readonly why: string }
  | { readonly icon: "wrong"; readonly trouble: Complaint };

/** What the tray icon says on hover. Windows cuts it after 127 characters. */
export const tooltipOf = (state: TrayState) => {
  if (state.icon === "working") return "Genta";
  if (state.icon === "silent") return `Genta\n${state.why}`;
  const { title, detail } = state.trouble;
  // A title is a headline, so some have no full stop.
  return `Genta\n${title.replace(/\.?$/, ".")} ${detail}`;
};
