import { Weekday } from "@genta/desktop/bells/localTime";
import { CalendarRowId } from "@genta/desktop/bells/schedule";
import { Update } from "@genta/desktop/screen/bridge";
import { Snapshot } from "@genta/desktop/screen/contract";
import * as Schema from "effect/Schema";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";

import { About, Failure } from "./ask.ts";
import { EditorStart } from "./placed.ts";
import { Sound } from "./sounds.ts";
import { Leftovers } from "./undated.ts";

export const { volume: Volume } = Snapshot.fields;
export type Volume = typeof Volume.Type;

/** What the right side shows in place of the bells of a day. */
export const Task = UiSchema.TaggedEnum({
  Bells: { initial: EditorStart },
  Calendar: { startsWithLater: Schema.Boolean },
});

export const AppMessage = UiSchema.TaggedEnum({
  ReceivedUpdate: { update: Update },
  FoundLeftovers: { leftovers: Leftovers },
  LostContact: {},
  ClickedRing: {},
  ClickedStop: {},
  ClickedStopHearing: {},
  TookUsual: { sound: Sound },
  ClickedMute: { muted: Schema.Boolean },
  MovedVolume: { volume: Volume },
  ReleasedVolume: { volume: Volume },
  ClickedDay: { day: Weekday },
  ClickedEdit: { day: Weekday, initial: EditorStart },
  ClickedCalendar: {},
  ClickedLater: {},
  ClickedEnd: { id: CalendarRowId },
  ClickedUndoEnd: {},
  ClickedResume: {},
  ClickedApplyDraft: {},
  ClickedDropDraft: {},
  CompletedAsk: { about: About, failure: Schema.NullOr(Failure) },
  /** `ended` is the row that ended, and `null` after the way back. */
  CompletedEnding: { failure: Schema.NullOr(Failure), ended: Schema.NullOr(CalendarRowId) },
  AppliedEditor: { days: Schema.Array(Weekday) },
  DroppedEditor: {},
  LeftEditor: {},
  ClosedCalendar: {},
});

const AppModel = Schema.Struct({
  /** Whether the last snapshot is still true. */
  contact: Schema.Literals(["waiting", "fine", "unreadable", "lost"]),
  snapshot: Schema.NullOr(Snapshot),
  /** The weekday that the user picked, or `null` for the one that matters now. */
  picked: Schema.NullOr(Weekday),
  /** What the user left behind and Genta could not save. */
  leftovers: Leftovers,
  task: Schema.NullOr(Task),
  /** Where the user holds the slider, until a snapshot says the same. */
  volume: Schema.NullOr(Volume),
  failure: Schema.NullOr(
    Schema.Struct({
      /** The early end of a row and its way back wait for the schedule, and have another place. */
      about: Schema.Literals([...About.literals, "ending"]),
      ...Failure.fields,
    }),
  ),
});
export type AppModel = typeof AppModel.Type;

export const AppDef = Html.component({
  name: "App",
  model: AppModel,
  message: AppMessage,
});
