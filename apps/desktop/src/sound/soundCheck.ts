import * as Effect from "effect/Effect";
import * as FiberHandle from "effect/FiberHandle";
import * as Schema from "effect/Schema";

import { Sound, SoundPlayer } from "../bells/soundPlayer.ts";

const Command = Schema.Union([
  Schema.TaggedStruct("Warm", {}),
  Schema.TaggedStruct("Ready", { sound: Sound }),
  Schema.TaggedStruct("Play", { sound: Sound }),
  Schema.TaggedStruct("Stop", {}),
]);
export type SoundCommand = typeof Command.Type;
const decodeCommand = Schema.decodeUnknownEffect(Command);

const reply = (answer: string) => Effect.sync(() => process.send?.(answer));

/**
 * Lets `scripts/smoke.ts` play sounds in the installed app. `process.send` exists only when the
 * program that started Genta opened a Node message channel to it. Windows never does that.
 */
export const answerSoundChecks = Effect.gen(function* () {
  const player = yield* SoundPlayer;
  const run = yield* FiberHandle.makeRuntime<never>();
  const answer = Effect.fn("answerSoundCheck")(function* (message: unknown) {
    const command = yield* decodeCommand(message);
    if (command._tag === "Stop") return;
    if (command._tag === "Warm") {
      yield* player.warm;
      yield* reply("Warm");
      return;
    }
    const sound = yield* player.ready(command.sound);
    yield* reply("Ready");
    yield* command._tag === "Ready" ? Effect.never : sound.play;
    yield* reply("Rang");
  });

  if (process.send === undefined) return;
  // A new command interrupts the one before it.
  process.on("message", (message: unknown) => {
    run(
      answer(message).pipe(
        Effect.scoped,
        Effect.tapError((error) => Effect.logError(error)),
        Effect.catch((error) => reply(error._tag)),
        Effect.onInterrupt(() => reply("Interrupted")),
      ),
    );
  });
});
