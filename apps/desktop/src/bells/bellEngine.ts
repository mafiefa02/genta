import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FiberHandle from "effect/FiberHandle";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Semaphore from "effect/Semaphore";

import { LocalClock } from "./localClock.ts";
import type { LocalMinute } from "./localTime.ts";
import { type RecordError, type Ring, RingRecord } from "./ringRecord.ts";
import { PlayerFailed, type Sound, SoundPlayer } from "./soundPlayer.ts";

const LONGEST_WAIT = Duration.seconds(5);
const RETRY_WAIT = Duration.seconds(2);

const PROBLEMS = {
  NoSpeaker: "no-speaker",
  SoundUnplayable: "sound-unplayable",
  PlayerFailed: "player-failed",
} as const;

export type Health =
  | { readonly _tag: "Working" }
  | { readonly _tag: "Failing"; readonly since: DateTime.Utc; readonly why: string };

/** Rings the bells of the live week for as long as its layer lives. */
export class BellEngine extends Context.Service<
  BellEngine,
  {
    readonly health: Effect.Effect<Health>;
    /** Mutes the bells of today, also the one that rings now. The mute ends with the date. */
    readonly setMuted: (muted: boolean) => Effect.Effect<void, RecordError>;
  }
>()("genta/bells/BellEngine") {
  static readonly layer = Layer.effect(
    BellEngine,
    Effect.gen(function* () {
      const clock = yield* LocalClock;
      const player = yield* SoundPlayer;
      const record = yield* RingRecord;

      const health = yield* Ref.make<Health>({ _tag: "Working" });
      const reportFailure = Effect.fnUntraced(function* (cause: Cause.Cause<unknown>) {
        yield* Effect.logError(cause);
        const now = yield* DateTime.now;
        const why = Cause.prettyErrors(cause)
          .map((error) => error.message)
          .join("\n");
        yield* Ref.update(health, (before) => ({
          _tag: "Failing" as const,
          since: before._tag === "Failing" ? before.since : now,
          why,
        }));
      });

      // Failures of a ringing fiber that no look has reported yet. The fiber may end long before the
      // next look, or another bell may take its place.
      let unreported: ReadonlyArray<Cause.Cause<RecordError>> = [];

      // A bug in the player must end up on the ring, like any other reason for silence.
      const ready = (sound: Sound) =>
        player.ready(sound).pipe(
          Effect.catchDefect((cause) => Effect.fail(new PlayerFailed({ cause }))),
          Effect.tapError((error) => Effect.logWarning(error)),
        );

      const prepare = (sound: Sound) =>
        ready(sound).pipe(
          Effect.map(({ play }) => ({ play, problem: null })),
          Effect.catchTags({
            SoundUnplayable: (error) =>
              sound === null
                ? Effect.fail(error)
                : Effect.map(ready(null), ({ play }) => ({
                    play,
                    problem: PROBLEMS.SoundUnplayable,
                  })),
          }),
        );

      const ringBell = Effect.fn("BellEngine.ringBell")(function* (ring: Ring) {
        const prepared = yield* Effect.result(prepare(ring.sound));
        if (Result.isFailure(prepared)) {
          yield* record.note(ring, PROBLEMS[prepared.failure._tag]);
          return;
        }
        const { play, problem } = prepared.success;
        const volume = yield* record.volume;
        if ((yield* clock.minute) !== ring.minute) return;

        yield* Effect.uninterruptibleMask((restore) =>
          Effect.gen(function* () {
            if (!(yield* record.claim(ring, problem))) return;
            const state = yield* restore(play(volume)).pipe(
              Effect.matchCauseEffect({
                onSuccess: () => Effect.succeed("rang" as const),
                onFailure: (cause) =>
                  Cause.hasInterruptsOnly(cause)
                    ? Effect.succeed("interrupted" as const)
                    : Effect.as(Effect.logError(cause), "failed" as const),
              }),
            );
            yield* record.settle(ring, state);
          }),
        );
      }, Effect.scoped);

      const ringMinute = Effect.fn("BellEngine.ringMinute")(function* (minute: LocalMinute) {
        while ((yield* clock.minute) === minute) {
          const waiting = yield* record.waiting(minute);
          if (waiting.length === 0) return;
          // Every bell gets its turn before the wait, so one that cannot play does not silence the
          // others in its minute.
          yield* Effect.forEach(waiting, ringBell, { discard: true });
          yield* Effect.sleep(RETRY_WAIT);
        }
      });

      const bells = yield* FiberHandle.make();
      const speaker = yield* Semaphore.make(1);
      // The new fiber waits until every older sound has stopped, and the look does not. So a player
      // that hangs cannot stop the clock.
      const startRinging = (minute: LocalMinute) =>
        FiberHandle.run(
          bells,
          speaker.withPermit(ringMinute(minute)).pipe(
            Effect.onError((cause) =>
              Effect.sync(() => {
                if (!Cause.hasInterruptsOnly(cause)) unreported = [...unreported, cause];
              }),
            ),
          ),
        );
      const warming = yield* FiberHandle.make();
      let current:
        | { readonly minute: LocalMinute; readonly fiber: Fiber.Fiber<void, RecordError> }
        | undefined;
      let warmedIn: LocalMinute | undefined;

      const look = Effect.gen(function* () {
        // The last fiber ends after all older ones, so no bell is being rung when it is done.
        if (current?.fiber.pollUnsafe() !== undefined) current = undefined;
        if (current === undefined) yield* record.interruptRinging;

        const { minute, waiting, bellNextMinute } = yield* record.catchUp;
        if (waiting.length > 0 && current?.minute !== minute) {
          current = { minute, fiber: yield* startRinging(minute) };
        }
        // Once a minute, because each call may open a window.
        const warmIn = bellNextMinute ? minute : undefined;
        if (warmIn !== undefined && warmIn !== warmedIn) {
          yield* FiberHandle.run(
            warming,
            Effect.catchDefect(player.warm, (defect) => Effect.logWarning(defect)),
          );
        }
        warmedIn = warmIn;
      });

      yield* look.pipe(
        Effect.matchCause({ onFailure: (cause) => [cause], onSuccess: () => [] }),
        Effect.flatMap((failed) => {
          const causes = [...unreported, ...failed];
          unreported = [];
          return causes.length === 0
            ? Ref.set(health, { _tag: "Working" })
            : reportFailure(Cause.fromReasons(causes.flatMap(({ reasons }) => reasons)));
        }),
        Effect.andThen(clock.untilNextMinute),
        Effect.flatMap((untilNextMinute) =>
          Effect.sleep(Duration.min(untilNextMinute, LONGEST_WAIT)),
        ),
        Effect.forever,
        Effect.forkScoped,
      );

      return BellEngine.of({
        health: Ref.get(health),
        setMuted: Effect.fn("BellEngine.setMuted")(function* (muted) {
          yield* record.setMuted(muted);
          if (muted && current !== undefined) yield* Fiber.interrupt(current.fiber);
        }),
      });
    }),
  );
}
