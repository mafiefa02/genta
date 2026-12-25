import { CommandFailed, SoundCommand } from "@genta/desktop/screen/contract";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Command from "effect/ui/Command";

import { AnyReply, Genta, Request } from "./genta.ts";
import { Leftovers, NO_LEFTOVERS, Undated } from "./undated.ts";

/** The one request that the page answers itself. It changes only the parts that it names. */
const KeepLeftovers = Schema.TaggedStruct("KeepLeftovers", {
  bells: Schema.optionalKey(Leftovers.fields.bells),
  dates: Schema.optionalKey(Leftovers.fields.dates),
});

/** Forgets what waits. The day of an early end is no such thing. */
export const FORGET_LEFTOVERS = {
  _tag: "KeepLeftovers",
  bells: NO_LEFTOVERS.bells,
  dates: NO_LEFTOVERS.dates,
} as const;

const NoContact = Schema.TaggedStruct("Failed", { reason: Schema.Literal("no-contact") });

/** How a request ended. */
export const Answer = Schema.Union([AnyReply, NoContact]);
export type Answer = typeof Answer.Type;

const NO_CONTACT = NoContact.make({ reason: "no-contact" });

const AnyRequest = Schema.Union([Request, KeepLeftovers]);
export type Requests = ReadonlyArray<typeof AnyRequest.Type>;

/** What Genta could not do, and why. */
export const Failure = Schema.Struct({
  request: Schema.Literals([
    "SaveDraft",
    "DiscardDraft",
    "Publish",
    "RingNow",
    "Stop",
    "SetMuted",
    "SetVolume",
    "ChooseUsualSound",
    "AddSound",
    "RemoveSound",
    "HearSound",
    "StopHearing",
    "SaveCalendar",
    "EndRow",
    "UndoEnd",
    "KeepLeftovers",
  ]),
  reason: Schema.Union([
    /** `outdated` means that the page was behind, and nothing is wrong. */
    Schema.Literals([...CommandFailed.fields.reason.literals, "no-contact", "outdated"]),
    /** Two rows of the calendar share a date. */
    Schema.Struct({ clash: Schema.Tuple([Schema.String, Schema.String]) }),
  ]),
});
export type Failure = typeof Failure.Type;

export const About = Schema.Literals(["schedule", "usualSound", "sound", "mute", "volume"]);
export type About = typeof About.Type;

/** Why Genta did not do it, or `null` when it did. */
const refusalOf = (answer: Answer): Failure["reason"] | null => {
  if (answer._tag === "Failed") return answer.reason;
  if (answer._tag === "Outdated") return "outdated";
  if (answer._tag !== "Overlapping") return null;
  const [one, other] = answer.rows;
  return { clash: [one.name, other.name] };
};

/** Sends requests in order, and stops at the first one that fails. */
export class Ask extends Command.Service<Ask>()("@genta/ui/ask/Ask", {
  args: {
    /** Requests about one thing wait for each other. */
    about: About,
    requests: Schema.Array(AnyRequest),
  },
  success: Schema.NullOr(Failure),
  mode: "queue",
  group: ["about"],
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const genta = yield* Genta;
      const undated = yield* Undated;
      return Effect.fnUntraced(function* ({ requests }) {
        for (const request of requests) {
          const reason =
            request._tag === "KeepLeftovers"
              ? yield* undated.keep(Struct.omit(request, ["_tag"])).pipe(
                  Effect.as(null),
                  Effect.catchTags({
                    NotKept: () => Effect.succeed("not-saved" as const),
                  }),
                )
              : yield* genta
                  .run(request)
                  .pipe(
                    Effect.catchTags({ NoContact: () => Effect.succeed(NO_CONTACT) }),
                    Effect.map(refusalOf),
                  );
          if (reason !== null) return { request: request._tag, reason };
        }
        return null;
      });
    }),
  );
}

/**
 * Sends a request about a sound, whose answer says more than whether it failed. Nothing waits behind
 * it, because `AddSound` takes as long as a person looks for a file.
 */
export class AskSound extends Command.Service<AskSound>()("@genta/ui/ask/AskSound", {
  args: { request: SoundCommand },
  success: Answer,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const genta = yield* Genta;
      return ({ request }) =>
        genta.run(request).pipe(Effect.catchTags({ NoContact: () => Effect.succeed(NO_CONTACT) }));
    }),
  );
}
