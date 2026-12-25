import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FiberHandle from "effect/FiberHandle";
import * as Metric from "effect/Metric";
import * as Schema from "effect/Schema";
import type * as Electron from "electron";

import { BellEngine } from "./bells/bellEngine.ts";
import { LocalClock } from "./bells/localClock.ts";
import { LocalDate, LocalMinute } from "./bells/localTime.ts";
import { type RecordError, RingRecord } from "./bells/ringRecord.ts";
import { Sound, SoundPlayer, Volume } from "./bells/soundPlayer.ts";
import type { makeNotifications } from "./notifications.ts";
import { Screen } from "./screen/screen.ts";
import { snapshotsTaken } from "./screen/windowLink.ts";

const Command = Schema.Union([
  Schema.TaggedStruct("Warm", {}),
  Schema.TaggedStruct("Ready", { sound: Sound }),
  Schema.TaggedStruct("Play", { sound: Sound, volume: Volume }),
  Schema.TaggedStruct("Stop", {}),
  Schema.TaggedStruct("Clock", {}),
  /** The path that a person would pick in the file window, which no script can drive. */
  Schema.TaggedStruct("AddSound", { file: Schema.String }),
  Schema.TaggedStruct("Report", { date: LocalDate }),
  Schema.TaggedStruct("CountSnapshots", {}),
  Schema.TaggedStruct("ReadTray", {}),
  Schema.TaggedStruct("ClickTrayMenu", { label: Schema.String }),
  Schema.TaggedStruct("ReadNotifications", {}),
  Schema.TaggedStruct("ClickNotification", { title: Schema.String }),
]);
export type SmokeCommand = typeof Command.Type;
const decodeCommand = Schema.decodeUnknownEffect(Command);

/** A string names a step that the command reached, or the error that ended it. */
export const SmokeReply = Schema.Union([
  Schema.String,
  Schema.TaggedStruct("Clock", { minute: LocalMinute }),
  Schema.TaggedStruct("Report", {
    health: Schema.Union([
      Schema.TaggedStruct("Working", {}),
      Schema.TaggedStruct("Failing", { why: Schema.String }),
    ]),
    rings: Schema.Array(
      Schema.Struct({
        minute: LocalMinute,
        name: Schema.String,
        status: Schema.String,
        problem: Schema.NullOr(Schema.String),
      }),
    ),
  }),
  Schema.TaggedStruct("Snapshots", { taken: Schema.Finite }),
  Schema.TaggedStruct("Tray", {
    tooltip: Schema.String,
    /** The visible ones, from top to bottom. */
    items: Schema.Array(Schema.Struct({ label: Schema.String, checked: Schema.Boolean })),
    timesOpened: Schema.Finite,
  }),
  Schema.TaggedStruct("Notifications", {
    /** Those that Genta has not taken away, from old to new. */
    kept: Schema.Array(
      Schema.Struct({ title: Schema.String, body: Schema.String, outcome: Schema.String }),
    ),
  }),
]);
export type SmokeReply = typeof SmokeReply.Type;
const encodeReply = Schema.encodeSync(SmokeReply);

const reply = (answer: SmokeReply) => Effect.sync(() => process.send?.(encodeReply(answer)));

type EngineServices = BellEngine | LocalClock | RingRecord | Screen;

type HookOptions<E> = {
  readonly engine: Effect.Effect<Context.Context<EngineServices>, E>;
  readonly tray: Pick<Electron.Tray, "closeContextMenu">;
  readonly menu: Pick<Electron.Menu, "items" | "on">;
  readonly readTooltip: () => string;
  readonly notifications: ReturnType<typeof makeNotifications>["shown"];
};

/**
 * Lets `scripts/smoke.ts` drive the installed app. `process.send` exists only when the program that
 * started Genta opened a Node message channel to it. Windows never does that.
 */
export const answerSmokeChecks = Effect.fn("answerSmokeChecks")(function* <
  E extends { readonly _tag: string },
>({ engine, tray, menu, readTooltip, notifications }: HookOptions<E>) {
  if (process.send === undefined) return;
  const player = yield* SoundPlayer;
  const run = yield* FiberHandle.makeRuntime<never>();
  let timesOpened = 0;
  menu.on("menu-will-show", () => {
    timesOpened += 1;
  });

  const askEngine = Effect.fnUntraced(function* (
    command: Extract<SmokeCommand, { readonly _tag: "Clock" | "Report" }>,
  ): Effect.fn.Return<SmokeReply, RecordError, EngineServices> {
    if (command._tag === "Clock") {
      return { _tag: "Clock", minute: yield* (yield* LocalClock).minute };
    }
    const record = yield* RingRecord;
    const health = yield* (yield* BellEngine).health;
    return { _tag: "Report", health, ...(yield* record.day(command.date)) };
  });

  const answer = Effect.fn("answerSmokeCheck")(function* (message: unknown) {
    const command = yield* decodeCommand(message);
    switch (command._tag) {
      case "Stop":
        // The command that it ends answers for both.
        return undefined;
      case "Warm":
        yield* player.warm;
        return "Warm";
      case "Ready":
      case "Play": {
        const sound = yield* player.ready(command.sound);
        yield* reply("Ready");
        yield* command._tag === "Ready" ? Effect.never : sound.play(command.volume);
        return "Rang";
      }
      case "AddSound": {
        const add = Effect.flatMap(Screen, ({ sounds }) => sounds.add(command.file));
        return `Added ${yield* Effect.provideContext(add, yield* engine)}`;
      }
      case "CountSnapshots": {
        const { count } = yield* Metric.value(snapshotsTaken);
        return { _tag: "Snapshots" as const, taken: count };
      }
      case "ReadTray": {
        const items = menu.items
          .filter(({ visible }) => visible)
          .map(({ label, checked }) => ({ label, checked }));
        tray.closeContextMenu();
        return { _tag: "Tray" as const, tooltip: readTooltip(), items, timesOpened };
      }
      case "ClickTrayMenu":
        menu.items.find(({ label }) => label === command.label)?.click();
        return "Clicked";
      case "ReadNotifications": {
        const kept = notifications.map(({ notification: { title, body }, outcome }) => ({
          title,
          body,
          outcome,
        }));
        return { _tag: "Notifications" as const, kept };
      }
      case "ClickNotification":
        notifications
          .find(({ notification }) => notification.title === command.title)
          ?.notification.emit("click");
        return "Clicked";
      default:
        return yield* Effect.provideContext(askEngine(command), yield* engine);
    }
  });

  // A new command interrupts the one before it.
  process.on("message", (message: unknown) => {
    run(
      answer(message).pipe(
        Effect.scoped,
        Effect.tapError((error) => Effect.logError(error)),
        Effect.catch((error) => Effect.succeed(error._tag)),
        Effect.flatMap((said) => (said === undefined ? Effect.void : reply(said))),
        Effect.onInterrupt(() => reply("Interrupted")),
      ),
    );
  });
});
