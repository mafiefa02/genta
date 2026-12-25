import { Reply } from "@genta/desktop/screen/bridge";
import { CommandFailed, SoundCommand } from "@genta/desktop/screen/contract";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";

import { Row } from "./editing.ts";
import { Genta, Request } from "./genta.ts";
import { Undated } from "./undated.ts";

/** The one request that the page answers itself. */
const KeepUndated = Schema.TaggedStruct("KeepUndated", { rows: Schema.Array(Row) });

const NoContact = Schema.TaggedStruct("Failed", { reason: Schema.Literal("no-contact") });

/** How a request ended. */
export const Answer = Schema.Union([Reply, NoContact]);
export type Answer = typeof Answer.Type;

const NO_CONTACT = NoContact.make({ reason: "no-contact" });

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
    "KeepUndated",
  ]),
  reason: Schema.Literals([...CommandFailed.fields.reason.literals, "no-contact"]),
});
export type Failure = typeof Failure.Type;

export const About = Schema.Literals(["schedule", "usualSound", "sound", "mute", "volume"]);
export type About = typeof About.Type;

/** Sends requests in order, and stops at the first one that fails. */
export class Ask extends Command.Service<Ask>()("@genta/ui/ask/Ask", {
  args: {
    /** Requests about one thing wait for each other. */
    about: About,
    requests: Schema.Array(Schema.Union([Request, KeepUndated])),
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
            request._tag === "KeepUndated"
              ? yield* undated
                  .keep(request.rows)
                  .pipe(
                    Effect.as(null),
                    Effect.catchTags({ NotKept: () => Effect.succeed("not-saved" as const) }),
                  )
              : yield* genta.run(request).pipe(
                  Effect.catchTags({ NoContact: () => Effect.succeed(NO_CONTACT) }),
                  Effect.map((answer) => (answer._tag === "Failed" ? answer.reason : null)),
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
