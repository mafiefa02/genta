import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";

import { NoSpeaker, SoundPlayer } from "./bells/soundPlayer.ts";
import { startEngine } from "./startEngine.ts";

const noSpeaker = Layer.succeed(
  SoundPlayer,
  SoundPlayer.of({ warm: Effect.void, ready: () => Effect.fail(new NoSpeaker()) }),
);

/** A folder in the place of the database, which SQLite cannot open. */
const makeBlockedDatabase = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const folder = yield* fs.makeTempDirectoryScoped();
  const databaseFile = path.join(folder, "genta.db");
  yield* fs.makeDirectory(databaseFile);
  return {
    files: { databaseFile, soundsFolder: path.join(folder, "sounds") },
    unblock: fs.remove(databaseFile, { recursive: true }),
  };
});

layer(Layer.merge(NodeServices.layer, noSpeaker))("startEngine", (it) => {
  it.effect("starts once the database can be opened, without a restart of Genta", () =>
    Effect.gen(function* () {
      const { files, unblock } = yield* makeBlockedDatabase;
      const engine = yield* Effect.forkScoped(Effect.exit(startEngine(files)));
      yield* TestClock.adjust(0);
      yield* unblock;
      yield* TestClock.adjust("1 second");
      assert.isTrue(Exit.isSuccess(yield* Fiber.join(engine)));
    }),
  );

  it.effect("gives up after a few seconds when the database stays shut", () =>
    Effect.gen(function* () {
      const { files } = yield* makeBlockedDatabase;
      const engine = yield* Effect.forkScoped(Effect.exit(startEngine(files)));
      yield* TestClock.adjust("5 seconds");
      assert.isTrue(Exit.isFailure(yield* Fiber.join(engine)));
    }),
  );
});
