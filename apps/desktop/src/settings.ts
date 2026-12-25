import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
// Electron takes the hardware acceleration switch only before it is ready, so the read cannot wait
// for an asynchronous file system.
// oxlint-disable-next-line effecttsgo/node-builtin-import -- see above
import * as NodeFS from "node:fs";

const Settings = Schema.Struct({
  hardwareAcceleration: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(true))),
  startAtLogin: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(true))),
});
type Settings = typeof Settings.Type;

const SettingsJson = Schema.fromJsonString(Settings);
const decodeSettings = Schema.decodeOption(SettingsJson);
const encodeSettings = Schema.encodeSync(SettingsJson);
const DEFAULTS = Schema.decodeSync(Settings)({});

class SettingsWriteError extends Schema.TaggedError<SettingsWriteError>()("SettingsWriteError", {
  cause: Schema.Defect(),
}) {}

/** Falls back to the defaults, because a damaged file must not stop the bells. */
export const readSettings = (file: string) =>
  Effect.try({ try: () => NodeFS.readFileSync(file, "utf8"), catch: () => undefined }).pipe(
    Effect.option,
    Effect.map(Option.flatMap(decodeSettings)),
    Effect.map(Option.getOrElse(() => DEFAULTS)),
  );

export const changeSettings = Effect.fn("changeSettings")(function* (
  file: string,
  change: Partial<Settings>,
) {
  const settings = { ...(yield* readSettings(file)), ...change };
  yield* Effect.try({
    try: () => {
      // A power cut during a plain write would leave half a file.
      const draft = `${file}.tmp`;
      NodeFS.writeFileSync(draft, encodeSettings(settings));
      NodeFS.renameSync(draft, file);
    },
    catch: (cause) => new SettingsWriteError({ cause }),
  });
});
