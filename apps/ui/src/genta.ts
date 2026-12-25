import { type CalendarBridge, CalendarReply, Reply, Update } from "@genta/desktop/screen/bridge";
import { CalendarCommand, Command, SoundCommand } from "@genta/desktop/screen/contract";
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

/** Everything that the page can ask the main process. */
export const Request = Schema.Union([Command, SoundCommand, CalendarCommand]);
export type Request = typeof Request.Type;

/** Everything that the main process can answer. */
export const AnyReply = Schema.Union([Reply, CalendarReply]);
export type AnyReply = typeof AnyReply.Type;

const isCalendarCommand = Schema.is(CalendarCommand);
const encodeCalendarCommand = Schema.encodeEffect(CalendarCommand);
const encodeCommand = Schema.encodeEffect(Schema.Union([Command, SoundCommand]));
const decodeReply = Schema.decodeUnknownEffect(AnyReply);
const decodeUpdate = Schema.decodeUnknownEffect(Update);

/** The main process, as the page sees it. */
export class Genta extends Context.Service<
  Genta,
  {
    readonly updates: Stream.Stream<Update, NoContact>;
    readonly run: (request: Request) => Effect.Effect<AnyReply, NoContact>;
  }
>()("@genta/ui/genta/Genta") {
  static readonly layer = (bridge: CalendarBridge) =>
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
        run: Effect.fn("Genta.run")(function* (request) {
          const reply: unknown = isCalendarCommand(request)
            ? yield* Effect.flatMap(encodeCalendarCommand(request), (command) =>
                Effect.tryPromise({ try: () => bridge.run(command), catch: noContact }),
              )
            : yield* Effect.flatMap(encodeCommand(request), (command) =>
                Effect.tryPromise({ try: () => bridge.run(command), catch: noContact }),
              );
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
