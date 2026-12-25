import * as Effect from "effect/Effect";
import * as FiberHandle from "effect/FiberHandle";

import {
  PlayerFailed,
  type PlayerError,
  type SoundPlayer,
  type SpeakerState,
} from "./soundPlayer.ts";

// A missing speaker is looked for more often, because someone may be connecting it right now.
const LOOK_AGAIN_AFTER = {
  present: "1 minute",
  absent: "10 seconds",
  unknown: "10 seconds",
} as const;
const FORGET_AFTER = "1 minute";

const SEEN = {
  NoSpeaker: "absent",
  // The player looks for the speaker before it opens the file.
  SoundUnplayable: "present",
  PlayerFailed: "unknown",
} as const;

/**
 * Remembers whether the computer has a speaker. Every look opens a hidden window, so Genta learns
 * from the windows that the bells open anyway, and looks on its own only while someone asks.
 */
export const watchSpeaker = Effect.fn("watchSpeaker")(function* (player: SoundPlayer["Service"]) {
  let state: SpeakerState = "unknown";
  let isDue = true;

  const aging = yield* FiberHandle.make();
  const learn = (seen: SpeakerState) =>
    Effect.suspend(() => {
      state = seen;
      isDue = false;
      return FiberHandle.run(
        aging,
        Effect.gen(function* () {
          yield* Effect.sleep(LOOK_AGAIN_AFTER[seen]);
          isDue = true;
          yield* Effect.sleep(FORGET_AFTER);
          state = "unknown";
        }),
      );
    });

  /** Learns from a use of the player. */
  const learnFrom = <A, E extends PlayerError, R>(use: Effect.Effect<A, E, R>) =>
    use.pipe(
      Effect.tap(() => learn("present")),
      Effect.tapError((error) => learn(SEEN[error._tag])),
    );

  /** A sound that was cut had a speaker until then, so the answer starts to age only now. */
  const learnFromSound = <A, E extends PlayerError, R>(sound: Effect.Effect<A, E, R>) =>
    Effect.onInterrupt(learnFrom(sound), () => learn("present"));

  const warming = yield* FiberHandle.make();
  const warm = learnFrom(
    Effect.catchDefect(player.warm, (cause) =>
      Effect.andThen(Effect.logWarning(cause), Effect.fail(new PlayerFailed({ cause }))),
    ),
  ).pipe(Effect.ignore);

  return {
    learnFrom,
    learnFromSound,
    warm: FiberHandle.run(warming, warm),
    /** Answers at once with what Genta knows, and looks again in the background when that is old. */
    ask: Effect.fnUntraced(function* ({ sounding }: { readonly sounding: boolean }) {
      // A sound that plays proves a speaker, however long ago Genta looked.
      if (sounding) return "present";
      if (isDue) yield* FiberHandle.run(warming, warm, { onlyIfMissing: true });
      return state;
    }),
  };
});
