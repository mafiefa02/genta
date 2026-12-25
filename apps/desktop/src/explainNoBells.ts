import * as Semaphore from "effect/Semaphore";

import { NO_BELLS } from "./screen/problems.ts";
import { showProblem } from "./showProblem.ts";

const oneDialog = Semaphore.makeUnsafe(1);

export const explainNoBells = oneDialog.withPermitsIfAvailable(1)(
  showProblem({
    message: NO_BELLS.title,
    detail: `${NO_BELLS.detail} Pilih Keluar pada menu ikon Genta di bilah tugas, lalu buka Genta kembali. Jika pesan ini muncul lagi, hubungi pengelola komputer Anda.`,
  }),
);
