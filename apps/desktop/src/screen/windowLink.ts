import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Metric from "effect/Metric";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";

import { Reply, Update } from "./bridge.ts";
import { Command } from "./contract.ts";
import { Screen } from "./screen.ts";

const LOOK_AGAIN_AFTER = "1 second";

const decodeCommand = Schema.decodeUnknownEffect(Command);
const encodeReply = Schema.encodeSync(Reply);
const encodeUpdate = Schema.encodeSync(Update);

const DONE = encodeReply({ _tag: "Done" });
const UNREADABLE = encodeUpdate({ _tag: "Unreadable" });

/** Every snapshot that Genta took for a window. It must stand still while no window is open. */
export const snapshotsTaken = Metric.counter("genta_snapshots_taken");

/** Speaks the encoded side of `Bridge` for the main window. It knows no Electron. */
export const makeWindowLink = Effect.gen(function* () {
  const screen = yield* Screen;
  const commandEnds = yield* PubSub.sliding<void>(1);

  /** Fails when the message is no command. */
  const run = Effect.fn("WindowLink.run")(function* (message: unknown) {
    const command = yield* decodeCommand(message);
    return yield* screen.run(command).pipe(
      Effect.ensuring(PubSub.publish(commandEnds, undefined)),
      Effect.as(DONE),
      Effect.tapError((error) => Effect.logWarning(error)),
      Effect.catchTags({
        CommandFailed: ({ reason }) => Effect.succeed(encodeReply({ _tag: "Failed", reason })),
      }),
    );
  });

  const look = Metric.update(snapshotsTaken, 1).pipe(
    Effect.andThen(screen.snapshot),
    Effect.map((snapshot) => encodeUpdate({ _tag: "Snapshot", snapshot })),
    Effect.tapError((error) => Effect.logError(error)),
    Effect.orElseSucceed(() => UNREADABLE),
    // An old snapshot that stays on the screen would look as if Genta worked.
    Effect.catchDefect((cause) => Effect.as(Effect.logError(cause), UNREADABLE)),
  );

  /** Looks at the screen until it is interrupted, so interrupt it when the window closes. */
  const sendUpdates = Effect.fnUntraced(function* (send: (update: typeof Update.Encoded) => void) {
    const ends = yield* PubSub.subscribe(commandEnds);
    let sent: typeof Update.Encoded | undefined;
    let commandEnded = false;
    while (true) {
      const update = yield* look;
      if (commandEnded || !Equal.equals(update, sent)) send(update);
      sent = update;
      commandEnded = Option.isSome(
        yield* Effect.timeoutOption(PubSub.take(ends), LOOK_AGAIN_AFTER),
      );
    }
  }, Effect.scoped);

  return { run, sendUpdates };
});
