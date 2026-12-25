import { Command as Request, CommandFailed } from "@genta/desktop/screen/contract";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";

import { Row } from "./editing.ts";
import { Genta } from "./genta.ts";
import { Undated } from "./undated.ts";

/** The one request that the page answers itself. */
const KeepUndated = Schema.TaggedStruct("KeepUndated", { rows: Schema.Array(Row) });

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
    "KeepUndated",
  ]),
  reason: Schema.Literals([...CommandFailed.fields.reason.literals, "no-contact"]),
});
export type Failure = typeof Failure.Type;

/** Sends requests in order, and stops at the first one that fails. */
export class Ask extends Command.Service<Ask>()("@genta/ui/ask/Ask", {
  args: {
    /** Requests about one thing wait for each other. */
    about: Schema.Literals(["schedule", "sound", "mute", "volume"]),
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
                  Effect.map((reply) => (reply._tag === "Failed" ? reply.reason : null)),
                  Effect.catchTags({ NoContact: () => Effect.succeed("no-contact" as const) }),
                );
          if (reason !== null) return { request: request._tag, reason };
        }
        return null;
      });
    }),
  );
}
