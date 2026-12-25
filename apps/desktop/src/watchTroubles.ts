import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as SqlClient from "effect/sql/SqlClient";

import { BellEngine } from "./bells/bellEngine.ts";
import { addMinutes, dateOf, type LocalMinute } from "./bells/localTime.ts";
import { type Day, RingRecord } from "./bells/ringRecord.ts";
import {
  aboutBells,
  aboutFailing,
  aboutRetry,
  aboutSpeaker,
  type Complaint,
  isLost,
  UNREADABLE,
} from "./screen/problems.ts";
import { bellOf } from "./screen/screen.ts";

const LOOK_AGAIN_AFTER = "5 seconds";
// About half a minute. A virus scanner can hold the database for a moment, and the next look of the
// engine then works. It counts looks, because the clock can jump while Genta fails.
const LOOKS_UNTIL_LASTING = 7;

type Rings = Day["rings"];

const isSilent = (ring: Rings[number]) => isLost(bellOf(ring));

/** A later bell that sounded proves that Genta rings again. */
const hasRungSince = (rings: Rings) => {
  const last = rings.findLast(({ status }) => status !== "waiting" && status !== "muted");
  return last === undefined || !isSilent(last);
};

type Outlets = {
  /** Shows a notification. The result takes it away, for when it is not true any more. */
  readonly warn: (warning: Complaint) => () => void;
  /** Shows what is wrong now, or that nothing is. It is called only when that changes. */
  readonly show: (trouble: Complaint | null) => void;
};

/**
 * Tells someone what is wrong while no window is open. It only reads what the bells leave behind,
 * so it opens no window and needs no `Screen.snapshot`.
 */
export const watchTroubles = Effect.fn("watchTroubles")(function* ({ warn, show }: Outlets) {
  const engine = yield* BellEngine;
  const record = yield* RingRecord;

  const read = Effect.gen(function* () {
    const { minute, today, next, volume } = yield* record.overview;
    // The last bell of a day is lost only when the next day has begun.
    const before = addMinutes(minute, -1);
    const lastNight =
      dateOf(before) === dateOf(minute)
        ? []
        : (yield* record.day(dateOf(before))).rings.filter((ring) => ring.minute === before);
    return { minute, rings: today.rings, lastNight, next: volume > 0 ? next : null };
  }).pipe(
    // The usual transaction of the database asks for the right to write.
    Effect.provideService(SqlClient.BeginTransaction, "BEGIN"),
    Effect.tapError((error) => Effect.logError(error)),
    Effect.orElseSucceed(() => null),
    Effect.catchDefect((cause) => Effect.as(Effect.logError(cause), null)),
  );

  // The run before this one has warned about these.
  const isOld = ({ minute, status }: Rings[number]) =>
    status === "failed" || (record.reachedBefore !== null && minute < record.reachedBefore);
  let isFirst = true;
  const told = new Set<number>();

  const warnOfLosses = (rings: Rings) => {
    const fresh = rings.filter((ring) => isSilent(ring) && !told.has(ring.id));
    for (const { id } of fresh) told.add(id);
    // One notification for all of them, so a computer that slept over ten bells does not show ten.
    const loss = aboutBells((isFirst ? fresh.filter((ring) => !isOld(ring)) : fresh).map(bellOf));
    isFirst = false;
    if (loss !== null) warn(loss);
  };

  let shown: { readonly about: string; readonly takeAway: () => void } | undefined;
  let lastAtRisk: LocalMinute | undefined;
  const takeAway = () => {
    shown?.takeAway();
    shown = undefined;
  };
  /** Keeps one notification for as long as its problem lasts. */
  const warnWhile = (about: string, warning: Complaint) => {
    if (shown?.about === about) return;
    takeAway();
    shown = { about, takeAway: warn(warning) };
  };

  let showing: Complaint | null = null;
  const showOnce = (trouble: Complaint | null) => {
    if (Equal.equals(trouble, showing)) return;
    showing = trouble;
    show(trouble);
  };

  let failedLooks = 0;
  const showFailure = (failure: Complaint) => {
    failedLooks += 1;
    if (failedLooks >= LOOKS_UNTIL_LASTING) warnWhile("Genta", failure);
    showOnce(failure);
  };

  const look = Effect.gen(function* () {
    const bells = yield* read;
    if (bells === null) return showFailure(UNREADABLE);
    warnOfLosses([...bells.lastNight, ...bells.rings]);
    const health = yield* engine.health;
    if (health._tag === "Failing") return showFailure(aboutFailing(health.since));
    failedLooks = 0;

    const { minute, rings, next } = bells;
    const today = rings.map(bellOf);
    if ((yield* engine.knownSpeaker) === "absent") {
      const isDue = next !== null && next.minute <= addMinutes(minute, 1);
      const isNear = isDue || (next !== null && dateOf(next.minute) === dateOf(minute));
      const trouble = aboutSpeaker(today, isNear ? next.minute : null);
      if (isDue && lastAtRisk !== next.minute) {
        lastAtRisk = next.minute;
        warnWhile(next.minute, trouble);
      } else if (shown?.about !== next?.minute) {
        takeAway();
      }
      return showOnce(trouble);
    }
    takeAway();
    return showOnce(aboutRetry(today) ?? (hasRungSince(rings) ? null : aboutBells(today)));
  });

  return yield* Effect.forever(Effect.andThen(look, Effect.sleep(LOOK_AGAIN_AFTER)));
});
