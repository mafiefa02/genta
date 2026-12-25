import * as Schema from "effect/Schema";

/** What the hidden window tells the main process about its one sound. */
export const SoundEvent = Schema.Union([
  Schema.TaggedStruct("NoSpeaker", {}),
  Schema.TaggedStruct("Broken", { reason: Schema.String }),
  Schema.TaggedStruct("Loaded", {}),
  Schema.TaggedStruct("Playing", {}),
  Schema.TaggedStruct("Ended", {}),
]);
export type SoundEvent = typeof SoundEvent.Type;
