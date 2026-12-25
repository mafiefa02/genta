import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Metric from "effect/Metric";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";

import { CalendarReply, Reply, Update } from "./bridge.ts";
import { CalendarCommand, Command, SoundCommand } from "./contract.ts";
import { Screen } from "./screen.ts";

const LOOK_AGAIN_AFTER = "1 second";

const decodeCommand = Schema.decodeUnknownEffect(
  Schema.Union([Command, SoundCommand, CalendarCommand]),
);
const isSoundCommand = Schema.is(SoundCommand);
const isCalendarCommand = Schema.is(CalendarCommand);
const encodeReply = Schema.encodeSync(Reply);
const encodeCalendarReply = Schema.encodeSync(CalendarReply);
const encodeUpdate = Schema.encodeSync(Update);

const DONE = encodeReply({ _tag: "Done" });
const CANCELLED = encodeReply({ _tag: "Cancelled" });
const UNREADABLE = encodeUpdate({ _tag: "Unreadable" });

/** Every snapshot that Genta took for a window. It must stand still while no window is open. */
export const snapshotsTaken = Metric.counter("genta_snapshots_taken");

/** Asks for the path of a file. `null` when the person takes none. */
type ChooseFile = Effect.Effect<string | null>;

/** Speaks the encoded side of `Bridge` for the main window. It knows no Electron. */
export const makeWindowLink = Effect.gen(function* () {
  const screen = yield* Screen;
  const commandEnds = yield* PubSub.sliding<void>(1);

  const { sounds, calendar } = screen;

  const addSound = Effect.fnUntraced(function* (chooseFile: ChooseFile) {
    const file = yield* chooseFile;
    if (file === null) return CANCELLED;
    return encodeReply({ _tag: "Added", sound: yield* sounds.add(file) });
  });

  const obeySound = (command: SoundCommand, chooseFile: ChooseFile) =>
    SoundCommand.match(command, {
      ChooseUsualSound: ({ sound }) => Effect.as(sounds.chooseUsual(sound), DONE),
      AddSound: () => addSound(chooseFile),
      RemoveSound: ({ sound }) => Effect.as(sounds.remove(sound), DONE),
      HearSound: ({ sound }) => Effect.as(sounds.hear(sound), DONE),
      StopHearing: () => Effect.as(sounds.stopHearing, DONE),
    });

  const obeyCalendar = (command: CalendarCommand) =>
    CalendarCommand.match(command, {
      SaveCalendar: (saved) => calendar.save(saved.calendar),
      EndRow: ({ id }) => calendar.endRow(id),
      UndoEnd: () => calendar.undoEnd,
    }).pipe(Effect.as(DONE));

  const obey = Effect.fnUntraced(function* (
    command: Command | SoundCommand | CalendarCommand,
    chooseFile: ChooseFile,
  ) {
    if (isSoundCommand(command)) return yield* obeySound(command, chooseFile);
    if (isCalendarCommand(command)) return yield* obeyCalendar(command);
    return yield* Effect.as(screen.run(command), DONE);
  });

  /** Fails when the message is no command. */
  const run = Effect.fn("WindowLink.run")(function* (message: unknown, chooseFile: ChooseFile) {
    const command = yield* decodeCommand(message);
    return yield* obey(command, chooseFile).pipe(
      Effect.ensuring(PubSub.publish(commandEnds, undefined)),
      Effect.tapError((error) => Effect.logWarning(error)),
      Effect.catchTags({
        CommandFailed: ({ reason }) => Effect.succeed(encodeReply({ _tag: "Failed", reason })),
        SoundRefused: ({ why }) => Effect.succeed(encodeReply({ _tag: "Refused", why })),
        RowsOverlap: ({ rows }) =>
          Effect.succeed(encodeCalendarReply({ _tag: "Overlapping", rows })),
        CalendarOutdated: () => Effect.succeed(encodeCalendarReply({ _tag: "Outdated" })),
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

  /** A person hears a sound to choose it here. Without the window, nobody could stop it. */
  const close = sounds.stopHearing;

  return { run, sendUpdates, close };
});
