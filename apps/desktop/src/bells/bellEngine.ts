import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FiberHandle from "effect/FiberHandle";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";

import type { Health } from "./health.ts";
import { LocalClock } from "./localClock.ts";
import type { LocalMinute } from "./localTime.ts";
import { type RecordError, type Ring, RingRecord } from "./ringRecord.ts";
import {
  PlayerFailed,
  type PlayerError,
  PROBLEMS,
  type ReadySound,
  type Sound,
  SoundPlayer,
  type SpeakerState,
} from "./soundPlayer.ts";
import { watchSpeaker } from "./speakerWatch.ts";

const LONGEST_WAIT = Duration.seconds(5);
const RETRY_WAIT = Duration.seconds(2);

type Heard = { readonly sound: Sound };

/** A sound that somebody asks for, and that belongs to no bell of the week. */
type ByHand = {
  readonly prepared: Effect.Effect<ReadySound, PlayerError | RecordError, Scope.Scope>;
  /** `null` for a bell that is rung by hand. */
  readonly hearing: Heard | null;
};

/** Rings the bells of the live plan for as long as its layer lives. */
export class BellEngine extends Context.Service<
  BellEngine,
  {
    readonly health: Effect.Effect<Health>;
    /** Mutes the bells of today, also the one that rings now. The mute ends with the date. */
    readonly setMuted: (muted: boolean) => Effect.Effect<void, RecordError>;
    readonly sounding: Effect.Effect<boolean>;
    /**
     * Plays the live usual sound, and ends when it has started. It is no bell of the week, so
     * nothing records it. It does nothing at volume 0, or while another sound has its turn. The bell
     * that ships with Genta stands in for a file that is missing or damaged.
     */
    readonly ringNow: Effect.Effect<void, PlayerError | RecordError>;
    /**
     * Plays a sound for a person who chooses one. It follows the rules of `ringNow`, but nothing
     * stands in for it, and it does end an older sound that is only heard.
     */
    readonly hear: (sound: Sound) => Effect.Effect<void, PlayerError | RecordError>;
    /** What `hear` plays now. */
    readonly heard: Effect.Effect<Heard | null>;
    /** Ends what `hear` started, and never a bell. */
    readonly stopHearing: Effect.Effect<void>;
    /** Succeeds when the sound could play now. It makes no sound. */
    readonly check: (sound: Sound) => Effect.Effect<void, PlayerError>;
    /**
     * What Genta knows about the speaker now. While someone asks, it also looks in the background
     * from time to time, but never while a sound plays.
     */
    readonly speaker: Effect.Effect<SpeakerState>;
    /** The same without a look, so it can be asked all day. Only the bells keep it fresh. */
    readonly knownSpeaker: Effect.Effect<SpeakerState>;
    /** Cuts the sound that plays, and ends when it is silent. */
    readonly stop: Effect.Effect<void>;
  }
>()("genta/bells/BellEngine") {
  static readonly layer = Layer.effect(
    BellEngine,
    Effect.gen(function* () {
      const clock = yield* LocalClock;
      const player = yield* SoundPlayer;
      const record = yield* RingRecord;
      const speaker = yield* watchSpeaker(player);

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

      // A window costs about 22 MB, so one that cannot play closes at once and not with the bell.
      const readyOrClosed = Effect.fnUntraced(function* (sound: Sound) {
        const window = yield* Scope.fork(yield* Effect.scope);
        return yield* player.ready(sound).pipe(
          Scope.provide(window),
          Effect.onError((cause) => Scope.close(window, Exit.failCause(cause))),
        );
      });

      // A bug in the player must end up on the ring, like any other reason for silence.
      const ready = (sound: Sound) =>
        readyOrClosed(sound).pipe(
          Effect.catchDefect((cause) => Effect.fail(new PlayerFailed({ cause }))),
          speaker.learnFrom,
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

      let sounding = false;
      let heard: Heard | null = null;
      const soundOut = (play: Effect.Effect<void, PlayerFailed>, hearing: Heard | null = null) =>
        Effect.suspend(() => {
          sounding = true;
          heard = hearing;
          return speaker.learnFromSound(play);
        }).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              sounding = false;
              heard = null;
            }),
          ),
        );

      /** The volume for a ring that may sound now. At volume 0, the ring ends as `muted`. */
      const audibleVolume = Effect.fnUntraced(function* (ring: Ring) {
        const volume = yield* record.volume;
        if ((yield* clock.minute) !== ring.minute) return Option.none();
        if (volume > 0) return Option.some(volume);
        yield* record.mute(ring);
        return Option.none();
      });

      const ringBell = Effect.fn("BellEngine.ringBell")(function* (ring: Ring) {
        // A bell that nobody will hear must not open a window.
        if (Option.isNone(yield* audibleVolume(ring))) return;
        const prepared = yield* Effect.result(prepare(ring.sound));
        if (Result.isFailure(prepared)) {
          yield* record.note(ring, PROBLEMS[prepared.failure._tag]);
          return;
        }
        const { play, problem } = prepared.success;
        // The player can take seconds to get ready, and the user can turn the volume down meanwhile.
        const volume = yield* audibleVolume(ring);
        if (Option.isNone(volume)) return;

        yield* Effect.uninterruptibleMask((restore) =>
          Effect.gen(function* () {
            if (!(yield* record.claim(ring, problem))) return;
            const state = yield* restore(soundOut(play(volume.value))).pipe(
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
          // Every bell gets its turn before the wait, so one that cannot play does not silence the
          // others in its minute.
          yield* Effect.forEach(waiting, ringBell, { discard: true });
          // The turn ends with the last bell, so the user can ring by hand at once.
          if ((yield* record.waiting(minute)).length === 0) return;
          yield* Effect.sleep(RETRY_WAIT);
        }
      });

      const turn = yield* FiberHandle.make();
      const takeTurn = yield* FiberHandle.runtime(turn)();
      const oneSound = yield* Semaphore.make(1);
      // The new fiber waits until every older sound has stopped, and the look does not. So a player
      // that hangs cannot stop the clock.
      const startRinging = (minute: LocalMinute) =>
        takeTurn(
          oneSound.withPermit(ringMinute(minute)).pipe(
            Effect.onError((cause) =>
              Effect.sync(() => {
                if (!Cause.hasInterruptsOnly(cause)) unreported = [...unreported, cause];
              }),
            ),
          ),
        );

      const ringByHand = Effect.fn("BellEngine.ringByHand")(
        function* (
          { prepared, hearing }: ByHand,
          started: Deferred.Deferred<void, PlayerError | RecordError>,
        ) {
          if ((yield* record.volume) === 0) return;
          const { play } = yield* prepared;
          const volume = yield* record.volume;
          yield* soundOut(
            Effect.andThen(Deferred.succeed(started, undefined), play(volume)),
            hearing,
          ).pipe(Effect.tapError((error) => Effect.logError(error)));
        },
        Effect.scoped,
        (ringing) => oneSound.withPermit(ringing),
        (ringing, _sound, started) =>
          Effect.onExit(ringing, (exit) =>
            Deferred.done(
              started,
              // A bell that was due, or a stop, came first. That is no failure.
              Exit.isFailure(exit) && !Cause.hasInterruptsOnly(exit.cause) ? exit : Exit.void,
            ),
          ),
      );
      let hearing: Fiber.Fiber<void, unknown> | undefined;
      const startByHand = Effect.fnUntraced(function* (sound: ByHand) {
        const started = yield* Deferred.make<void, PlayerError | RecordError>();
        // Nothing can run between the check and the start.
        yield* Effect.suspend(() => {
          if (Option.isSome(FiberHandle.getUnsafe(turn))) return Effect.void;
          const fiber = takeTurn(ringByHand(sound, started));
          if (sound.hearing !== null) hearing = fiber;
          return Deferred.await(started);
        });
      });
      const stopHearing = Effect.suspend(() =>
        hearing === undefined ? Effect.void : Fiber.interrupt(hearing),
      );

      let current:
        | { readonly minute: LocalMinute; readonly fiber: Fiber.Fiber<void, RecordError> }
        | undefined;
      let warmedIn: LocalMinute | undefined;

      const look = Effect.gen(function* () {
        if (current?.fiber.pollUnsafe() !== undefined) current = undefined;
        // Whoever rings a bell holds the permit, so no bell is being rung while it is free.
        yield* oneSound.withPermitsIfAvailable(1)(record.interruptRinging);

        const { minute, waiting, bellNextMinute } = yield* record.catchUp;
        if (waiting.length > 0 && current?.minute !== minute) {
          current = { minute, fiber: startRinging(minute) };
        }
        // Once a minute, because each call may open a window.
        const warmIn = bellNextMinute ? minute : undefined;
        if (warmIn !== undefined && warmIn !== warmedIn) {
          yield* speaker.warm;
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
        sounding: Effect.sync(() => sounding),
        ringNow: startByHand({
          prepared: Effect.flatMap(record.live, ({ usualSound }) => prepare(usualSound)),
          hearing: null,
        }),
        // A stop and then a start, so the turn is free in between and a due bell can take it.
        hear: (sound) =>
          Effect.andThen(stopHearing, startByHand({ prepared: ready(sound), hearing: { sound } })),
        heard: Effect.sync(() => heard),
        stopHearing,
        check: (sound) => Effect.scoped(Effect.asVoid(ready(sound))),
        speaker: Effect.suspend(() => speaker.ask({ sounding })),
        knownSpeaker: speaker.known,
        stop: FiberHandle.clear(turn),
      });
    }),
  );
}
