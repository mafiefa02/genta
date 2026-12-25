import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { ChangeToday, DayKind } from "../bells/calendar.ts";
import { Health } from "../bells/health.ts";
import { LocalMinute, LocalTime } from "../bells/localTime.ts";
import { Calendar, CalendarRowId, CalendarRowName, NO_DATES, Week } from "../bells/schedule.ts";
import { Problem, Sound, SoundFile, SpeakerState, Volume } from "../bells/soundPlayer.ts";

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
  /** Only a bell that does not play the live usual sound has it. `null` is the shipped bell. */
  otherSound: Schema.optionalKey(Sound),
});

const AddedSound = Schema.Struct({
  sound: SoundFile,
  /** Its file is gone, so the shipped bell stands in for it until somebody adds the file again. */
  isMissing: Schema.Boolean,
  /** How many bells of the plan play it, as their own sound or as the usual one. */
  bells: Schema.Struct({ live: Schema.Int, draft: Schema.Int }),
  /** A bell or the usual sound names it, live or in the draft. Genta refuses to remove it then. */
  isUsed: Schema.Boolean,
});

/** In a `Sound`, `null` is always the shipped bell. Only in a `Week` is it the usual sound. */
const Sounds = Schema.Struct({
  usual: Schema.Struct({ live: Sound, draft: Sound }),
  /** What a person brought in, by name. */
  added: Schema.Array(AddedSound),
  /** What `HearSound` plays now. */
  heard: Schema.NullOr(Schema.Struct({ sound: Sound })),
});

const NO_SOUNDS = { usual: { live: null, draft: null }, added: [], heard: null };

/** Rows that are over are not in it, and a later start that has come is `live` or `draft` itself. */
const CalendarNow = Schema.Struct({
  live: Calendar,
  draft: Calendar,
  today: DayKind,
  tomorrow: DayKind,
  /** What `Publish` would do to the bells of today that are still to come. */
  ifPublished: ChangeToday,
  /** The row that `UndoEnd` brings back. */
  ended: Schema.NullOr(CalendarRowName),
});

const USUAL_DAY = { _tag: "Usual" } as const;
const NO_CALENDAR = {
  live: NO_DATES,
  draft: NO_DATES,
  today: USUAL_DAY,
  tomorrow: USUAL_DAY,
  ifPublished: { day: USUAL_DAY, lost: [], gained: [], otherSound: [] },
  ended: null,
};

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
  // Genta always sends these. The defaults keep the snapshots that the tests of the page write by hand.
  sounds: Sounds.pipe(Schema.withDecodingDefaultKey(Effect.succeed(NO_SOUNDS))),
  calendar: CalendarNow.pipe(Schema.withDecodingDefaultKey(Effect.succeed(NO_CALENDAR))),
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

/**
 * What the screen can ask about sounds. It stands beside `Command`, because a page that knows only
 * `Command` handles every case of it.
 */
export const SoundCommand = Schema.TaggedUnion({
  /** Saves it in the draft, like `SaveDraft`. */
  ChooseUsualSound: { sound: Sound },
  /** Opens the file window of the system. */
  AddSound: {},
  RemoveSound: { sound: SoundFile },
  HearSound: { sound: Sound },
  /** Ends only what `HearSound` plays, and never a bell. */
  StopHearing: {},
});
export type SoundCommand = typeof SoundCommand.Type;

/** What the screen can ask about dates. It stands beside `Command`, as `SoundCommand` does. */
export const CalendarCommand = Schema.TaggedUnion({
  /** Saves the rows and the later start in the draft, like `SaveDraft`. */
  SaveCalendar: { calendar: Calendar },
  /** Ends a live row that covers today, at once and without `Publish`. */
  EndRow: { id: CalendarRowId },
  UndoEnd: {},
});
export type CalendarCommand = typeof CalendarCommand.Type;

/** `not-saved` means that the database refused, and that nothing changed. */
export class CommandFailed extends Schema.TaggedError<CommandFailed>()("CommandFailed", {
  reason: Schema.Literals([...Problem.literals, "not-saved"]),
  cause: Schema.Defect(),
}) {}

/** Genta did not take or remove a sound, although nothing is broken. */
export class SoundRefused extends Schema.TaggedError<SoundRefused>()("SoundRefused", {
  why: Schema.Literals(["unplayable", "too-large", "bad-name", "in-use"]),
}) {}
