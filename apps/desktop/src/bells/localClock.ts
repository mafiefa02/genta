import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { type LocalMinute, minuteOf } from "./localTime.ts";

const MINUTE_MILLIS = 60_000;

// It runs at every reading, because the time zone can change while Genta runs. `Intl` looks the
// zone up again each time. The local getters of `Date` may keep the old one.
const computerZone = Effect.sync(DateTime.zoneMakeLocal);

/** The wall clock, as a person in front of the computer reads it. */
export class LocalClock extends Context.Service<
  LocalClock,
  {
    readonly minute: Effect.Effect<LocalMinute>;
    readonly untilNextMinute: Effect.Effect<Duration.Duration>;
  }
>()("genta/bells/LocalClock") {
  static readonly make = (options: {
    readonly millis: Effect.Effect<number>;
    readonly zone: Effect.Effect<DateTime.TimeZone>;
  }) =>
    LocalClock.of({
      minute: Effect.zipWith(options.millis, options.zone, (millis, zone) =>
        minuteOf(DateTime.setZone(DateTime.makeUnsafe(millis), zone)),
      ),
      untilNextMinute: Effect.map(options.millis, (millis) =>
        Duration.millis(MINUTE_MILLIS - (millis % MINUTE_MILLIS)),
      ),
    });

  static readonly layer = Layer.succeed(
    LocalClock,
    LocalClock.make({ millis: Clock.currentTimeMillis, zone: computerZone }),
  );
}
