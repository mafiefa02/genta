import {
  BROKEN_FILE,
  BROKEN_PLAYER,
  NEXT_IS_TRIED,
  NO_SPEAKER_NOW,
  REINSTALL,
} from "@genta/desktop/screen/problems";

import type { Failure } from "./ask.ts";

const NOT_DONE = {
  SaveDraft: "Perubahan belum tersimpan.",
  DiscardDraft: "Perubahan belum dibatalkan.",
  Publish: "Belum berlaku.",
  RingNow: "Bel tidak berbunyi.",
  Stop: "Bel belum berhenti.",
  SetMuted: "Pilihan senyap belum berubah.",
  SetVolume: "Volume belum berubah.",
  KeepUndated: "Perubahan belum tersimpan.",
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
