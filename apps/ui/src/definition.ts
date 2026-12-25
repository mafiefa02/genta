import { Weekday } from "@genta/desktop/bells/localTime";
import { Update } from "@genta/desktop/screen/bridge";
import { Snapshot } from "@genta/desktop/screen/contract";
import * as Schema from "effect/Schema";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";

import { Failure } from "./ask.ts";

export const { volume: Volume } = Snapshot.fields;
export type Volume = typeof Volume.Type;
const About = Schema.Literals(["schedule", "sound", "mute", "volume"]);
export type About = typeof About.Type;

export const AppMessage = UiSchema.TaggedEnum({
  ReceivedUpdate: { update: Update },
  LostContact: {},
  ClickedRing: {},
  ClickedStop: {},
  ClickedMute: { muted: Schema.Boolean },
  MovedVolume: { volume: Volume },
  ReleasedVolume: { volume: Volume },
  ClickedDay: { day: Weekday },
  ClickedEdit: { day: Weekday },
  ClickedAdd: { day: Weekday },
  ClickedResume: {},
  ClickedApplyDraft: {},
  ClickedDropDraft: {},
  CompletedAsk: { about: About, failure: Schema.NullOr(Failure) },
  AppliedEditor: { days: Schema.Array(Weekday) },
  DroppedEditor: {},
});

const AppModel = Schema.Struct({
  /** Whether the last snapshot is still true. */
  contact: Schema.Literals(["waiting", "fine", "unreadable", "lost"]),
  snapshot: Schema.NullOr(Snapshot),
  /** The weekday that the user picked, or `null` for the one that matters now. */
  picked: Schema.NullOr(Weekday),
  /** What the editor starts with. A `null` day goes on with the saved draft. */
  editor: Schema.NullOr(Schema.Struct({ day: Schema.NullOr(Weekday), add: Schema.Boolean })),
  /** Where the user holds the slider, until a snapshot says the same. */
  volume: Schema.NullOr(Volume),
  failure: Schema.NullOr(Schema.Struct({ about: About, ...Failure.fields })),
});
export type AppModel = typeof AppModel.Type;

export const AppDef = Html.component({
  name: "App",
  model: AppModel,
  message: AppMessage,
});
