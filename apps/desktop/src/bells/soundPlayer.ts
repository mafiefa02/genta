import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";

/** The name of a file in Genta's sounds folder. It is never a path. */
export const SoundFile = Schema.String.check(
  Schema.isPattern(/^[^/\\:\p{Cc}]*[^/\\:\p{Cc}.][^/\\:\p{Cc}]*$/u),
).pipe(Schema.brand("SoundFile"));
export type SoundFile = typeof SoundFile.Type;

/** `null` is the bell that ships with Genta. */
export const Sound = Schema.NullOr(SoundFile);
export type Sound = typeof Sound.Type;

export class NoSpeaker extends Schema.TaggedError<NoSpeaker>()("NoSpeaker", {}) {}

export class SoundUnplayable extends Schema.TaggedError<SoundUnplayable>()("SoundUnplayable", {
  cause: Schema.Defect(),
}) {}

export class PlayerFailed extends Schema.TaggedError<PlayerFailed>()("PlayerFailed", {
  cause: Schema.Defect(),
}) {}

export type ReadySound = {
  /** Plays the sound to its end. An interrupt stops the sound. */
  readonly play: Effect.Effect<void, PlayerFailed>;
};

/** Bells and previews both play through it, so a preview proves that the bell can play. */
export class SoundPlayer extends Context.Service<
  SoundPlayer,
  {
    /** Prepares for a `ready` within the next minute. It may do nothing. */
    readonly warm: Effect.Effect<void>;
    /**
     * Succeeds only when a speaker is present and the sound can play. It makes no sound, so the
     * engine can still leave the bell unclaimed.
     */
    readonly ready: (
      sound: Sound,
    ) => Effect.Effect<ReadySound, NoSpeaker | SoundUnplayable | PlayerFailed, Scope.Scope>;
  }
>()("genta/bells/SoundPlayer") {}
