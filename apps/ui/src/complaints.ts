import {
  BROKEN_FILE,
  BROKEN_PLAYER,
  NEXT_IS_TRIED,
  NO_SPEAKER_NOW,
  REINSTALL,
} from "@genta/desktop/screen/problems";

import type { SoundCommand } from "@genta/desktop/screen/contract";

import type { Answer, Failure } from "./ask.ts";
import type { NoDates } from "./dates.ts";
import { nameOf, quote, type Sound } from "./sounds.ts";
import { quoted } from "./words.ts";

const NOT_DONE = {
  SaveDraft: "Perubahan belum tersimpan.",
  DiscardDraft: "Perubahan belum dibatalkan.",
  Publish: "Belum berlaku.",
  RingNow: "Bel tidak berbunyi.",
  Stop: "Bel belum berhenti.",
  SetMuted: "Pilihan senyap belum berubah.",
  SetVolume: "Volume belum berubah.",
  ChooseUsualSound: "Suara belum diganti.",
  AddSound: "Suara belum ditambahkan.",
  RemoveSound: "Suara belum dihapus.",
  HearSound: "Suara tidak dapat diputar.",
  StopHearing: "Suara belum berhenti.",
  SaveCalendar: "Kalender belum tersimpan.",
  EndRow: "Belum berakhir.",
  UndoEnd: "Belum kembali.",
  KeepLeftovers: "Perubahan belum tersimpan.",
} as const satisfies Record<Failure["request"], string>;

const BECAUSE = {
  "no-speaker": NO_SPEAKER_NOW,
  "sound-unplayable": `${BROKEN_FILE} ${REINSTALL}`,
  "player-failed": `${BROKEN_PLAYER} ${NEXT_IS_TRIED}`,
  "not-saved": "Penyimpanan Genta bermasalah. Coba lagi.",
  "no-contact": "Genta tidak dapat menjalankannya. Tutup jendela ini, lalu buka lagi.",
  // Nothing is wrong. Something else changed first, and the screen already shows it.
  outdated: "Kalender sudah berubah. Ini keadaan yang terbaru.",
} as const satisfies Record<Extract<Failure["reason"], string>, string>;

/** Two rows of the calendar with bells of their own share a date. */
export const aboutClash = (
  [one, other]: readonly [string, string],
  whatToDo = "Ubah salah satunya.",
) => `${quoted(one)} dan ${quoted(other)} jatuh pada tanggal yang sama. ${whatToDo}`;

export const aboutFailure = ({ request, reason }: Failure) => {
  if (reason === "outdated") return BECAUSE.outdated;
  const because = typeof reason === "string" ? BECAUSE[reason] : aboutClash(reason.clash);
  return `${NOT_DONE[request]} ${because}`;
};

/** Why the page cannot use what the user typed as a date. */
export const aboutNoDates = (typed: string, why: NoDates) => {
  if (why === "backwards") return "Tanggal akhir ada sebelum tanggal mulai.";
  if (why === "missing") return `Tanggal “${typed}” tidak ada.`;
  if (why === "past") return `Tanggal “${typed}” sudah lewat.`;
  return `Tanggal “${typed}” tidak terbaca. Tulis seperti 21/1.`;
};

export const CANNOT_CHECK =
  "Genta perlu pengeras suara untuk memeriksa suara baru. Sambungkan pengeras suara, lalu tambahkan lagi.";

const NOT_ADDED = {
  unplayable: "Berkas itu tidak dapat dibunyikan. Pilih berkas lain.",
  "too-large": "Berkas itu lebih dari 100 MB. Pilih berkas yang lebih kecil.",
  "bad-name": "Nama berkas itu tidak dapat dipakai. Ganti namanya, lalu tambahkan lagi.",
} as const;

const notHeard = (sound: Sound, reason: Extract<Failure["reason"], string>) => {
  const why =
    reason === "sound-unplayable"
      ? `Berkasnya rusak atau hilang.${sound === null ? ` ${REINSTALL}` : ""}`
      : BECAUSE[reason];
  return `${sound === null ? nameOf(sound) : quote(sound)} tidak dapat diputar. ${why}`;
};

/** What the list of sounds says after a request, or `null` when there is nothing to say. */
export const aboutAnswer = (request: SoundCommand, answer: Answer) => {
  if (answer._tag === "Refused") {
    if (answer.why !== "in-use") return NOT_ADDED[answer.why];
    const name = request._tag === "RemoveSound" ? quote(request.sound) : "Suara itu";
    return `${name} masih dipakai. Pilih suara lain untuk belnya dahulu.`;
  }
  if (answer._tag !== "Failed") return null;
  const { reason } = answer;
  if (request._tag === "HearSound") return notHeard(request.sound, reason);
  if (request._tag === "AddSound" && reason === "no-speaker") return CANNOT_CHECK;
  if (request._tag === "AddSound" && reason === "sound-unplayable") return NOT_ADDED.unplayable;
  return aboutFailure({ request: request._tag, reason });
};
