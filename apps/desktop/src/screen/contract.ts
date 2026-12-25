import * as Schema from "effect/Schema";

import { Health } from "../bells/health.ts";
import { LocalMinute, LocalTime } from "../bells/localTime.ts";
import { Week } from "../bells/schedule.ts";
import { Problem, SpeakerState, Volume } from "../bells/soundPlayer.ts";

// The page of the window imports this file, so it may import only files that need no Node, no
// Electron, and no database. docs/screens.md explains every field and command.

const BellOfToday = Schema.Struct({
  time: LocalTime,
  name: Schema.NonEmptyString,
  status: Schema.Literals([
    "coming",
    "ringing",
    "rang",
    "interrupted",
    "failed",
    "missed",
    "muted",
  ]),
  /** Why the bell is silent so far, or why the shipped bell stood in for its sound. */
  problem: Schema.NullOr(Problem),
});

/** Everything that the screen shows. */
export const Snapshot = Schema.Struct({
  minute: LocalMinute,
  today: Schema.Array(BellOfToday),
  next: Schema.NullOr(Schema.Struct({ minute: LocalMinute, name: Schema.NonEmptyString })),
  live: Week,
  draft: Week,
  sounding: Schema.Boolean,
  muted: Schema.Boolean,
  volume: Volume,
  speaker: SpeakerState,
  health: Health,
});
export type Snapshot = typeof Snapshot.Type;

/** Everything that the screen can ask Genta to do. */
export const Command = Schema.TaggedUnion({
  SaveDraft: { week: Week },
  DiscardDraft: {},
  Publish: {},
  RingNow: {},
  Stop: {},
  SetMuted: { muted: Schema.Boolean },
  SetVolume: { volume: Volume },
});
export type Command = typeof Command.Type;

/** `not-saved` means that the database refused, and that nothing changed. */
export class CommandFailed extends Schema.TaggedError<CommandFailed>()("CommandFailed", {
  reason: Schema.Literals([...Problem.literals, "not-saved"]),
  cause: Schema.Defect(),
}) {}
