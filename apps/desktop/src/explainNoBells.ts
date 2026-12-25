import * as Semaphore from "effect/Semaphore";

import { showProblem } from "./showProblem.ts";

const oneDialog = Semaphore.makeUnsafe(1);

export const explainNoBells = oneDialog.withPermitsIfAvailable(1)(
  showProblem({
    message: "Genta tidak dapat membunyikan bel.",
    detail:
      "Data bel tidak dapat dibuka, sehingga tidak ada bel yang akan berbunyi. Pilih Keluar pada menu ikon Genta di bilah tugas, lalu buka Genta kembali. Jika pesan ini muncul lagi, hubungi pengelola komputer Anda.",
  }),
);
