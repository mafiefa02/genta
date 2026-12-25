import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Semaphore from "effect/Semaphore";

import { BellEngine } from "./bells/bellEngine.ts";
import { layerDatabase } from "./bells/database.ts";
import { LocalClock } from "./bells/localClock.ts";
import { RingRecord } from "./bells/ringRecord.ts";
import { Schedules } from "./bells/schedules.ts";
import { Screen } from "./screen/screen.ts";
import { showProblem } from "./showProblem.ts";

// A database can open and still refuse to be read or written, and the engine would then only say so
// in `health`. The engine repeats this look, and a repeat in the same minute changes nothing.
const firstLook = Layer.effectDiscard(Effect.flatMap(RingRecord, (record) => record.catchUp));

/** The running bell engine, and what a window needs from it. It fails when no bell could ring. */
export const layerEngine = (databaseFile: string) =>
  Screen.layer.pipe(
    Layer.provideMerge(BellEngine.layer),
    Layer.provideMerge(firstLook),
    Layer.provideMerge(RingRecord.layer),
    Layer.provideMerge(Schedules.layer),
    Layer.provideMerge(layerDatabase(databaseFile)),
    Layer.provideMerge(LocalClock.layer),
  );

const oneDialog = Semaphore.makeUnsafe(1);

export const explainNoBells = oneDialog.withPermitsIfAvailable(1)(
  showProblem({
    message: "Genta tidak dapat membunyikan bel.",
    detail:
      "Data bel tidak dapat dibuka, sehingga tidak ada bel yang akan berbunyi. Pilih Keluar pada menu ikon Genta di bilah tugas, lalu buka Genta kembali. Jika pesan ini muncul lagi, hubungi pengelola komputer Anda.",
  }),
);
