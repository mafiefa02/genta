import { type Bridge, Reply, Update } from "@genta/desktop/screen/bridge";
import { Command } from "@genta/desktop/screen/contract";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

/** The main process is not there, or it says something that this page cannot read. */
export class NoContact extends Schema.TaggedError<NoContact>()("NoContact", {
  cause: Schema.Defect(),
}) {}

const noContact = (cause: unknown) => new NoContact({ cause });

const encodeCommand = Schema.encodeEffect(Command);
const decodeReply = Schema.decodeUnknownEffect(Reply);
const decodeUpdate = Schema.decodeUnknownEffect(Update);

/** The main process, as the page sees it. */
export class Genta extends Context.Service<
  Genta,
  {
    readonly updates: Stream.Stream<Update, NoContact>;
    readonly run: (command: Command) => Effect.Effect<Reply, NoContact>;
  }
>()("@genta/ui/genta/Genta") {
  static readonly layer = (bridge: Bridge) =>
    Layer.succeed(
      Genta,
      Genta.of({
        updates: Stream.callback<typeof Update.Encoded>(
          (queue) =>
            Effect.acquireRelease(
              Effect.sync(() => bridge.subscribe((update) => Queue.offerUnsafe(queue, update))),
              (stop) => Effect.sync(stop),
            ),
          // An old update says nothing that the newest one does not.
          { bufferSize: 1, strategy: "sliding" },
        ).pipe(
          Stream.mapEffect((update) => decodeUpdate(update)),
          Stream.mapError(noContact),
        ),
        run: Effect.fn("Genta.run")(function* (command) {
          const encoded = yield* encodeCommand(command);
          const reply = yield* Effect.tryPromise({
            try: () => bridge.run(encoded),
            catch: noContact,
          });
          return yield* decodeReply(reply);
        }, Effect.mapError(noContact)),
      }),
    );

  /** For a page that opens without the preload script. */
  static readonly layerMissing = Layer.succeed(
    Genta,
    Genta.of({
      updates: Stream.fail(noContact("window.genta is missing")),
      run: () => Effect.fail(noContact("window.genta is missing")),
    }),
  );
}
