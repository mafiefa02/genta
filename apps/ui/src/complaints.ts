import type { Snapshot } from "@genta/desktop/screen/contract";

import type { Failure } from "./ask.ts";
import { showTime } from "./words.ts";

type BellOfToday = Snapshot["today"][number];
type Problem = NonNullable<BellOfToday["problem"]>;

const NO_SPEAKER = "Pengeras suara tidak ditemukan.";
const BROKEN_FILE = "Berkas suaranya rusak atau hilang.";
const BROKEN_PLAYER = "Pemutar suara bermasalah.";

const CONNECT = "Sambungkan pengeras suara.";
// Another sound that cannot play is replaced by the bell that ships with Genta, so a bell stays
// silent for this reason only when Genta's own file is broken.
const REINSTALL = "Pasang ulang Genta.";
const NEXT_IS_TRIED = "Bel berikutnya tetap akan dicoba.";

export const NO_SPEAKER_NOW = `${NO_SPEAKER} ${CONNECT}`;

/** What went wrong with a bell of today, and then why and what follows from it. */
export type Complaint = { readonly title: string; readonly detail: string };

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

/** What went wrong with the bells of today, and a headline for when the day is over. */
export const aboutToday = (
  today: Snapshot["today"],
): (Complaint & { readonly headline: string }) | null => {
  const silent = today.filter(({ status }) => status === "missed" || status === "failed");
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
export const aboutRetry = (today: Snapshot["today"]): Complaint | null => {
  const bell = today.find(({ status, problem }) => status === "coming" && problem !== null);
  return bell === undefined || bell.problem === null
    ? null
    : {
        title: `Bel ${showTime(bell.time)} belum berbunyi.`,
        detail: `${STILL_SILENT[bell.problem]} Genta masih mencoba.`,
      };
};

const NOT_DONE = {
  SaveDraft: "Perubahan belum tersimpan.",
  DiscardDraft: "Perubahan belum dibatalkan.",
  Publish: "Belum berlaku.",
  RingNow: "Bel tidak berbunyi.",
  Stop: "Bel belum berhenti.",
  SetMuted: "Pilihan senyap belum berubah.",
  SetVolume: "Volume belum berubah.",
} as const satisfies Record<Failure["request"], string>;

const BECAUSE = {
  "no-speaker": NO_SPEAKER_NOW,
  "sound-unplayable": `${BROKEN_FILE} ${REINSTALL}`,
  "player-failed": `${BROKEN_PLAYER} ${NEXT_IS_TRIED}`,
  "not-saved": "Penyimpanan Genta bermasalah. Coba lagi.",
  "no-contact": "Genta tidak dapat menjalankannya. Tutup jendela ini, lalu buka lagi.",
} as const satisfies Record<Failure["reason"], string>;

export const aboutFailure = ({ request, reason }: Failure) =>
  `${NOT_DONE[request]} ${BECAUSE[reason]}`;
