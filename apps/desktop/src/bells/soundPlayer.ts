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

/** Genta's own volume, in percent. Windows has another one on top of it. */
export const Volume = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 })).pipe(
  Schema.brand("Volume"),
);
export type Volume = typeof Volume.Type;

/** `unknown` until Genta has looked, and when its last look is too old or failed. */
export const SpeakerState = Schema.Literals(["present", "absent", "unknown"]);
export type SpeakerState = typeof SpeakerState.Type;

export class NoSpeaker extends Schema.TaggedError<NoSpeaker>()("NoSpeaker", {}) {}

export class SoundUnplayable extends Schema.TaggedError<SoundUnplayable>()("SoundUnplayable", {
  cause: Schema.Defect(),
}) {}

export class PlayerFailed extends Schema.TaggedError<PlayerFailed>()("PlayerFailed", {
  cause: Schema.Defect(),
}) {}

export type PlayerError = NoSpeaker | SoundUnplayable | PlayerFailed;

/** The same errors in the database and on the screen. */
export const Problem = Schema.Literals(["no-speaker", "sound-unplayable", "player-failed"]);
export type Problem = typeof Problem.Type;

export const PROBLEMS = {
  NoSpeaker: "no-speaker",
  SoundUnplayable: "sound-unplayable",
  PlayerFailed: "player-failed",
} as const satisfies Record<PlayerError["_tag"], Problem>;

export type ReadySound = {
  /** Plays the sound to its end. An interrupt stops the sound. */
  readonly play: (volume: Volume) => Effect.Effect<void, PlayerFailed>;
};

/** Bells and previews both play through it, so a preview proves that the bell can play. */
export class SoundPlayer extends Context.Service<
  SoundPlayer,
  {
    /** Prepares for a `ready` within the next minute, and fails when the shipped bell cannot play. */
    readonly warm: Effect.Effect<void, PlayerError>;
    /**
     * Succeeds only when a speaker is present and the sound can play. It makes no sound, so the
     * engine can still leave the bell unclaimed.
     */
    readonly ready: (sound: Sound) => Effect.Effect<ReadySound, PlayerError, Scope.Scope>;
  }
>()("genta/bells/SoundPlayer") {}
