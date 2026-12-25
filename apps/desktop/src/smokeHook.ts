import type * as Cause from "effect/Cause";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FiberHandle from "effect/FiberHandle";
import * as Schema from "effect/Schema";
import type * as Electron from "electron";

import { BellEngine } from "./bells/bellEngine.ts";
import { LocalClock } from "./bells/localClock.ts";
import { LocalDate, LocalMinute } from "./bells/localTime.ts";
import { type RecordError, RingRecord } from "./bells/ringRecord.ts";
import { DayPlan, Schedule } from "./bells/schedule.ts";
import { Schedules } from "./bells/schedules.ts";
import { Sound, SoundPlayer, Volume } from "./bells/soundPlayer.ts";

const Command = Schema.Union([
  Schema.TaggedStruct("Warm", {}),
  Schema.TaggedStruct("Ready", { sound: Sound }),
  Schema.TaggedStruct("Play", { sound: Sound, volume: Volume }),
  Schema.TaggedStruct("Stop", {}),
  Schema.TaggedStruct("Publish", { plan: DayPlan, schedule: Schedule }),
  Schema.TaggedStruct("Clock", {}),
  Schema.TaggedStruct("Report", { date: LocalDate }),
  Schema.TaggedStruct("ReadTrayMenu", {}),
  Schema.TaggedStruct("ClickTrayMenu", { label: Schema.String }),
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
  Schema.TaggedStruct("TrayMenu", {
    items: Schema.Array(Schema.Struct({ label: Schema.String, checked: Schema.Boolean })),
  }),
]);
export type SmokeReply = typeof SmokeReply.Type;
const encodeReply = Schema.encodeSync(SmokeReply);

const reply = (answer: SmokeReply) => Effect.sync(() => process.send?.(encodeReply(answer)));

type EngineServices = BellEngine | LocalClock | RingRecord | Schedules;

type HookOptions<E> = {
  readonly engine: Effect.Effect<Context.Context<EngineServices>, E>;
  readonly menu: Pick<Electron.Menu, "items" | "emit">;
};

/**
 * Lets `scripts/smoke.ts` drive the installed app. `process.send` exists only when the program that
 * started Genta opened a Node message channel to it. Windows never does that.
 */
export const answerSmokeChecks = Effect.fn("answerSmokeChecks")(function* <
  E extends { readonly _tag: string },
>({ engine, menu }: HookOptions<E>) {
  if (process.send === undefined) return;
  const player = yield* SoundPlayer;
  const run = yield* FiberHandle.makeRuntime<never>();

  const askEngine = Effect.fnUntraced(function* (
    command: Extract<SmokeCommand, { readonly _tag: "Publish" | "Clock" | "Report" }>,
  ): Effect.fn.Return<SmokeReply, RecordError | Cause.NoSuchElementError, EngineServices> {
    if (command._tag === "Clock") {
      return { _tag: "Clock", minute: yield* (yield* LocalClock).minute };
    }
    const record = yield* RingRecord;
    if (command._tag === "Report") {
      const health = yield* (yield* BellEngine).health;
      return { _tag: "Report", health, ...(yield* record.day(command.date)) };
    }
    const schedules = yield* Schedules;
    yield* schedules.saveDayPlan(command.plan);
    yield* schedules.saveSchedule(command.schedule);
    yield* record.publish(command.schedule.id);
    return "Published";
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
      case "ReadTrayMenu": {
        // Windows may refuse to open a menu that nobody clicked, so this tells the menu that it opens.
        menu.emit("menu-will-show");
        const items = menu.items.map(({ label, checked }) => ({ label, checked }));
        return { _tag: "TrayMenu" as const, items };
      }
      case "ClickTrayMenu":
        menu.items.find(({ label }) => label === command.label)?.click();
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
