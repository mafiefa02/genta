import type { Snapshot } from "@genta/desktop/screen/contract";

import type { Failure } from "./ask.ts";
import { showTime } from "./words.ts";

type BellOfToday = Snapshot["today"][number];
type Problem = NonNullable<BellOfToday["problem"]>;

const WHY = {
  "no-speaker": "Pengeras suara tidak ditemukan.",
  "sound-unplayable": "Berkas suaranya rusak atau hilang.",
  "player-failed": "Pemutar suara bermasalah.",
} as const satisfies Record<Problem, string>;

const why = ({ status, problem }: BellOfToday) => {
  // The speaker can be back by now.
  if (problem !== null) return WHY[problem].replace(".", " saat itu.");
  return status === "missed"
    ? "Genta tidak berjalan saat itu."
    : "Suaranya tidak terdengar sampai selesai.";
};

/** What went wrong with the bells of today, in one breath. */
export const aboutToday = (today: Snapshot["today"]) => {
  const silent = today.filter(({ status }) => status === "missed" || status === "failed");
  const last = silent.at(-1);
  if (last === undefined) return null;
  const time = showTime(last.time);
  if (silent.length > 1) {
    return `${silent.length} bel tidak berbunyi semestinya, terakhir ${time}. ${why(last)}`;
  }
  return last.status === "missed"
    ? `Bel ${time} terlewat. ${why(last)}`
    : `Bel ${time} gagal berbunyi. ${why(last)}`;
};

/** A bell that Genta still tries to ring within its minute. */
export const aboutRetry = (today: Snapshot["today"]) => {
  const bell = today.find(({ status, problem }) => status === "coming" && problem !== null);
  return bell === undefined || bell.problem === null
    ? null
    : `Bel ${showTime(bell.time)} belum berbunyi. ${WHY[bell.problem]} Genta masih mencoba.`;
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
  ...WHY,
  "not-saved": "Penyimpanan Genta bermasalah. Coba lagi.",
  "no-contact": "Genta tidak dapat menjalankannya. Tutup jendela ini, lalu buka lagi.",
} as const satisfies Record<Failure["reason"], string>;

export const aboutFailure = ({ request, reason }: Failure) =>
  `${NOT_DONE[request]} ${BECAUSE[reason]}`;
