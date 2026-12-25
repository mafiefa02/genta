import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Order from "effect/Order";
import * as SqlClient from "effect/sql/SqlClient";

import { BellEngine } from "../bells/bellEngine.ts";
import { timeOf } from "../bells/localTime.ts";
import { type Day, type RecordError, RingRecord } from "../bells/ringRecord.ts";
import { ScheduleId, type WeekPlan } from "../bells/schedule.ts";
import { Schedules } from "../bells/schedules.ts";
import { type PlayerError, PROBLEMS } from "../bells/soundPlayer.ts";
import { Command, CommandFailed, type Snapshot } from "./contract.ts";

const DRAFT = ScheduleId.make("draft");

const explain = (error: PlayerError | RecordError) =>
  new CommandFailed({
    reason:
      error._tag === "SqlError" || error._tag === "SchemaError"
        ? "not-saved"
        : PROBLEMS[error._tag],
    cause: error,
  });

/** A ring of the record as a bell of today. */
export const bellOf = ({ minute, name, status, problem }: Day["rings"][number]) => ({
  time: timeOf(minute),
  name,
  status: status === "waiting" ? ("coming" as const) : status,
  problem,
});

/** What the screen shows, and what it can ask Genta to do. It knows no window. */
export class Screen extends Context.Service<
  Screen,
  {
    /** It is cheap, and it never writes, so a window can ask for it every second. */
    readonly snapshot: Effect.Effect<Snapshot, RecordError>;
    /** Ends when the next snapshot shows the change. */
    readonly run: (command: Command) => Effect.Effect<void, CommandFailed>;
  }
>()("genta/screen/Screen") {
  static readonly layer = Layer.effect(
    Screen,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const engine = yield* BellEngine;
      const record = yield* RingRecord;
      const schedules = yield* Schedules;

      // Until the user saves a draft, there is nothing that differs from the live week.
      const draftOver = (live: WeekPlan) =>
        Effect.catchTags(schedules.weekPlan(DRAFT), {
          NoSuchElementError: () => Effect.succeed(live),
        });

      const readSaved = Effect.gen(function* () {
        const overview = yield* record.overview;
        return { ...overview, draft: yield* draftOver(overview.live) };
      }).pipe(
        sql.withTransaction,
        // The usual transaction of the database asks for the right to write.
        Effect.provideService(SqlClient.BeginTransaction, "BEGIN"),
      );

      const snapshot = Effect.gen(function* () {
        const { minute, today, next, live, draft, muted, volume } = yield* readSaved;
        const bells = [
          ...today.rings.map(bellOf),
          ...today.coming.map(({ minute: due, name }) => ({
            time: timeOf(due),
            name,
            status: "coming" as const,
            problem: null,
          })),
        ];
        return {
          minute,
          // A minute that rang under a wrong clock can be later than a bell that is still to come.
          today: Arr.sortWith(bells, ({ time }) => time, Order.String),
          next: next && { minute: next.minute, name: next.name },
          live: live.week,
          draft: draft.week,
          sounding: yield* engine.sounding,
          muted,
          volume,
          speaker: yield* engine.speaker,
          health: yield* engine.health,
        };
      });

      const discardDraft = Effect.flatMap(record.live, (live) =>
        schedules.saveWeekPlan(DRAFT, live),
      ).pipe(sql.withTransaction);

      /** Changes one part of the draft and keeps the other. */
      const editDraft = Effect.fnUntraced(function* (change: Partial<WeekPlan>) {
        const draft = yield* draftOver(yield* record.live);
        yield* schedules.saveWeekPlan(DRAFT, { ...draft, ...change });
      }, sql.withTransaction);

      const run = Effect.fn("Screen.run")((command: Command) =>
        Command.match(command, {
          SaveDraft: ({ week }) => editDraft({ week }),
          DiscardDraft: () => discardDraft,
          Publish: () =>
            Effect.catchTags(record.publish(DRAFT), {
              // Without a saved draft, the live week is what the screen shows as the draft.
              NoSuchElementError: () => Effect.void,
            }),
          RingNow: () => engine.ringNow,
          Stop: () => engine.stop,
          SetMuted: ({ muted }) => engine.setMuted(muted),
          SetVolume: ({ volume }) => record.setVolume(volume),
        }).pipe(Effect.mapError(explain)),
      );

      return Screen.of({ snapshot, run });
    }),
  );
}
