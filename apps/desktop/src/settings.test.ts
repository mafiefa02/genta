import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { readSettings, changeSettings } from "./settings.ts";

const settingsFile = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  return path.join(yield* fs.makeTempDirectoryScoped(), "settings.json");
});

layer(NodeServices.layer)("settings", (it) => {
  it.effect("turns hardware acceleration on by default", () =>
    Effect.gen(function* () {
      assert.isTrue((yield* readSettings(yield* settingsFile)).hardwareAcceleration);
    }),
  );

  it.effect("remembers that it was turned off", () =>
    Effect.gen(function* () {
      const file = yield* settingsFile;
      yield* changeSettings(file, { hardwareAcceleration: false });
      assert.isFalse((yield* readSettings(file)).hardwareAcceleration);
    }),
  );

  it.effect("keeps the other settings when one changes", () =>
    Effect.gen(function* () {
      const file = yield* settingsFile;
      yield* changeSettings(file, { startAtLogin: false });
      yield* changeSettings(file, { hardwareAcceleration: false });
      assert.deepStrictEqual(yield* readSettings(file), {
        hardwareAcceleration: false,
        startAtLogin: false,
      });
    }),
  );

  it.effect("starts with the defaults when the file is damaged", () =>
    Effect.gen(function* () {
      const file = yield* settingsFile;
      yield* (yield* FileSystem.FileSystem).writeFileString(file, '{"hardwareAccel');
      assert.isTrue((yield* readSettings(file)).hardwareAcceleration);
    }),
  );
});
