import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

import { BellEngine } from "./bells/bellEngine.ts";
import { everyDay } from "./bells/schedule.ts";
import {
  bell,
  calendarOf,
  dayOff,
  JAKARTA,
  makeComputer,
  MONDAY,
  publish,
  TUESDAY,
  WEDNESDAY,
} from "./computer.testkit.ts";
import { watchTroubles } from "./watchTroubles.ts";

const USUAL = everyDay(() => [bell("06:45"), bell("06:50")]);

/** Everything that the watcher says while `use` runs: `warn <title>` and `icon <state>`. */
const watched = Effect.fnUntraced(function* <A, E, R>(use: Effect.Effect<A, E, R>) {
  const said = new Array<string>();
  yield* Effect.forkScoped(
    watchTroubles({
      warn: ({ title }) => {
        said.push(`warn ${title}`);
        return () => {};
      },
      show: ({ icon }) => said.push(`icon ${icon}`),
    }),
  );
  yield* use;
  return said;
}, Effect.scoped);

layer(NodeServices.layer)("watchTroubles on a day off", (it) => {
  it.effect("says nothing while bell times pass in silence, and nothing after midnight", () =>
    Effect.gen(function* () {
      const { computer, runGentaOn, setWallClock } = yield* makeComputer(
        JAKARTA,
        `${MONDAY} 06:43`,
      );
      yield* Effect.gen(function* () {
        yield* publish(USUAL, null, calendarOf([dayOff(MONDAY)]));
        const said = yield* watched(
          Effect.gen(function* () {
            yield* TestClock.adjust("10 minutes");
            yield* setWallClock(`${MONDAY} 23:59`);
            yield* TestClock.adjust("2 minutes");
          }),
        );
        assert.deepStrictEqual(said, []);
        assert.deepStrictEqual(computer.heard, []);
      }).pipe(runGentaOn(":memory:"));
    }),
  );

  it.effect(
    "says nothing at a start on a day off, or after one that the computer slept through",
    () =>
      Effect.gen(function* () {
        const { runGenta, setWallClock } = yield* makeComputer(JAKARTA, `${MONDAY} 07:00`);
        yield* publish(USUAL, null, calendarOf([dayOff(`${TUESDAY}/${WEDNESDAY}`)])).pipe(runGenta);
        const startAt = Effect.fnUntraced(function* (time: string) {
          yield* setWallClock(time);
          return yield* watched(TestClock.adjust("1 minute")).pipe(runGenta);
        });
        assert.deepStrictEqual(yield* startAt(`${TUESDAY} 09:00`), []);
        assert.deepStrictEqual(yield* startAt("2027-01-21 06:00"), []);
      }),
  );

  it.effect("shows a day off as silent only when the day is muted too", () =>
    Effect.gen(function* () {
      const { runGentaOn } = yield* makeComputer(JAKARTA, `${MONDAY} 06:43`);
      yield* Effect.gen(function* () {
        const { setMuted } = yield* BellEngine;
        yield* publish(USUAL, null, calendarOf([dayOff(MONDAY)]));
        const said = yield* watched(
          Effect.gen(function* () {
            yield* TestClock.adjust("1 minute");
            yield* setMuted(true);
            yield* TestClock.adjust("10 seconds");
            yield* setMuted(false);
            yield* TestClock.adjust("10 minutes");
          }),
        );
        assert.deepStrictEqual(said, ["icon silent", "icon working"]);
      }).pipe(runGentaOn(":memory:"));
    }),
  );
});
