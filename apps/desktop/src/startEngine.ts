import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Scope from "effect/Scope";

import { BellEngine } from "./bells/bellEngine.ts";
import { layerDatabase } from "./bells/database.ts";
import { LocalClock } from "./bells/localClock.ts";
import { RingRecord } from "./bells/ringRecord.ts";
import { Schedules } from "./bells/schedules.ts";
import { Screen } from "./screen/screen.ts";

// A database can open and still refuse to be read or written, and the engine would then only say so
// in `health`. The engine repeats this look, and a repeat in the same minute changes nothing.
const firstLook = Layer.effectDiscard(Effect.flatMap(RingRecord, (record) => record.catchUp));

const layerEngine = (databaseFile: string) =>
  Screen.layer.pipe(
    Layer.provideMerge(BellEngine.layer),
    Layer.provideMerge(firstLook),
    Layer.provideMerge(RingRecord.layer),
    Layer.provideMerge(Schedules.layer),
    Layer.provideMerge(layerDatabase(databaseFile)),
    Layer.provideMerge(LocalClock.layer),
  );

// A failed try leaves an open database behind, and the next one must not wait for its locks.
const tryOnce = Effect.fn("startEngine.tryOnce")(function* (databaseFile: string) {
  const scope = yield* Scope.fork(yield* Scope.Scope);
  return yield* Layer.buildWithScope(layerEngine(databaseFile), scope).pipe(
    Effect.onError((cause) => Scope.close(scope, Exit.failCause(cause))),
  );
});

/**
 * The running bell engine, and what a window needs from it. It fails when no bell could ring, but
 * not at once: another program, such as a virus scanner at login, can hold the file for a moment.
 */
export const startEngine = (databaseFile: string) =>
  Effect.retry(tryOnce(databaseFile), { schedule: Schedule.spaced("1 second"), times: 5 });
