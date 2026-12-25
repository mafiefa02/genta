import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, layer } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { everyDay } from "../bells/schedule.ts";
import { bell, JAKARTA, makeComputer, MONDAY } from "../computer.testkit.ts";
import type { Update } from "./bridge.ts";
import { makeWindowLink } from "./windowLink.ts";

/** An update as a line, such as `06:40 present 100%`. */
const lineOf = (update: typeof Update.Encoded) =>
  update._tag === "Unreadable"
    ? "unreadable"
    : `${update.snapshot.minute.slice(11)} ${update.snapshot.speaker} ${update.snapshot.volume}%`;

const subscribe = Effect.fnUntraced(function* (
  link: Effect.Success<typeof makeWindowLink>,
): Effect.fn.Return<{ lines: Array<string>; stop: Effect.Effect<void> }> {
  const lines = new Array<string>();
  const fiber = yield* Effect.forkDetach(link.sendUpdates((update) => lines.push(lineOf(update))));
  yield* TestClock.adjust(0);
  return { lines, stop: Fiber.interrupt(fiber) };
});

layer(NodeServices.layer)("the link to the window", (it) => {
  it.effect("sends what the screen shows at once, and then only what changed", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:40`);
      computer.preparation = Duration.millis(500);
      yield* Effect.gen(function* () {
        const { lines, stop } = yield* subscribe(yield* makeWindowLink);
        assert.deepStrictEqual(lines, ["06:40 unknown 100%"]);
        yield* TestClock.adjust("59 seconds");
        assert.deepStrictEqual(lines, ["06:40 unknown 100%", "06:40 present 100%"]);
        yield* TestClock.adjust("2 seconds");
        assert.deepStrictEqual(lines.slice(2), ["06:41 present 100%"]);
        yield* stop;
      }).pipe(runGenta);
    }),
  );

  it.effect("runs a command, answers it, and sends an update right after it", () =>
    Effect.gen(function* () {
      const { runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:40`);
      yield* Effect.gen(function* () {
        const link = yield* makeWindowLink;
        const { lines, stop } = yield* subscribe(link);
        yield* TestClock.adjust("1 second");
        lines.length = 0;

        assert.deepStrictEqual(yield* link.run({ _tag: "SetVolume", volume: 20 }), {
          _tag: "Done",
        });
        yield* TestClock.adjust(0);
        assert.deepStrictEqual(lines, ["06:40 present 20%"]);

        yield* link.run({ _tag: "SetVolume", volume: 20 });
        yield* TestClock.adjust(0);
        assert.deepStrictEqual(lines, ["06:40 present 20%", "06:40 present 20%"]);
        yield* stop;
      }).pipe(runGenta);
    }),
  );

  it.effect("says why a command failed, and still sends an update", () =>
    Effect.gen(function* () {
      const { runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:40`);
      yield* Effect.gen(function* () {
        const link = yield* makeWindowLink;
        const { lines, stop } = yield* subscribe(link);
        yield* TestClock.adjust("1 second");
        lines.length = 0;
        yield* (yield* SqlClient.SqlClient)`
          CREATE TRIGGER disk_full BEFORE UPDATE ON engine
          BEGIN SELECT RAISE(FAIL, 'disk full'); END`;
        assert.deepStrictEqual(yield* link.run({ _tag: "SetVolume", volume: 20 }), {
          _tag: "Failed",
          reason: "not-saved",
        });
        yield* TestClock.adjust(0);
        assert.deepStrictEqual(lines, ["06:40 present 100%"]);
        yield* stop;
      }).pipe(runGenta);
    }),
  );

  it.effect("refuses a command with a wrong shape, and changes nothing", () =>
    Effect.gen(function* () {
      const { runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:40`);
      yield* Effect.gen(function* () {
        const link = yield* makeWindowLink;
        const { lines, stop } = yield* subscribe(link);
        yield* TestClock.adjust("1 second");
        lines.length = 0;
        const week = { ...everyDay(() => []), monday: [{ ...bell("06:45"), time: "6:45" }] };
        const refusals = yield* Effect.forEach(
          [
            undefined,
            "Publish",
            { _tag: "DeleteEverything" },
            { _tag: "SetVolume", volume: 400 },
            { _tag: "SaveDraft", week },
          ],
          (message) => Effect.flip(link.run(message)),
        );
        assert.deepStrictEqual(
          refusals.map(({ _tag }) => _tag),
          refusals.map(() => "SchemaError"),
        );
        yield* TestClock.adjust("5 seconds");
        assert.deepStrictEqual(lines, []);
        yield* stop;
      }).pipe(runGenta);
    }),
  );

  it.effect("stops looking for the speaker when the last subscriber stops", () =>
    Effect.gen(function* () {
      const { computer, runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:40`);
      yield* Effect.gen(function* () {
        const link = yield* makeWindowLink;
        const first = yield* subscribe(link);
        const second = yield* subscribe(link);
        assert.deepStrictEqual(second.lines, ["06:40 present 100%"]);
        yield* first.stop;
        const heardByFirst = first.lines.length;
        yield* TestClock.adjust("3 minutes");
        assert.strictEqual(first.lines.length, heardByFirst);
        assert.include(second.lines.at(-1), "06:43");
        assert.isAbove(computer.warmed.length, 1);

        yield* second.stop;
        const looks = computer.warmed.length;
        yield* link.run({ _tag: "SetVolume", volume: 20 });
        yield* TestClock.adjust("10 minutes");
        assert.strictEqual(computer.warmed.length, looks);
      }).pipe(runGenta);
    }),
  );

  it.effect("says once that the database cannot be read, and recovers with it", () =>
    Effect.gen(function* () {
      const { runGenta } = yield* makeComputer(JAKARTA, `${MONDAY} 06:40`);
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const { lines, stop } = yield* subscribe(yield* makeWindowLink);
        yield* TestClock.adjust("1 second");
        lines.length = 0;
        yield* sql`ALTER TABLE engine RENAME TO lost`;
        yield* TestClock.adjust("3 seconds");
        assert.deepStrictEqual(lines, ["unreadable"]);
        yield* sql`ALTER TABLE lost RENAME TO engine`;
        yield* TestClock.adjust("1 second");
        assert.deepStrictEqual(lines, ["unreadable", "06:40 present 100%"]);
        yield* stop;
      }).pipe(runGenta);
    }),
  );
});
