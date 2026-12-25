import { CalendarRowId } from "@genta/desktop/bells/schedule";
import { LocalDate } from "@genta/desktop/bells/localTime";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Schema from "effect/Schema";

import { DateRow } from "./dates.ts";
import { Row } from "./editing.ts";

/** The bells that wait for a weekday, and where they belong. */
export const UndatedBells = Schema.Struct({
  rows: Schema.Array(Row),
  /** The row of the calendar that they are for, or `null` for the usual week. */
  rowId: Schema.NullOr(CalendarRowId),
  /** When the usual week gets them, or `null` for at once. */
  startsOn: Schema.NullOr(LocalDate),
});
export type UndatedBells = typeof UndatedBells.Type;

/** A row that the user ended early, and the day of it. */
const Ended = Schema.Struct({ id: CalendarRowId, on: LocalDate });

/** What the user left behind and the draft of Genta has no place for. */
export const Leftovers = Schema.Struct({
  bells: Schema.NullOr(UndatedBells),
  /** Rows of the calendar that Genta does not take yet. */
  dates: Schema.Array(DateRow),
  /**
   * Genta can undo the end of a row for weeks, and does not say when it was. It is missing in what
   * an older page kept.
   */
  ended: Schema.NullOr(Ended).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
});
export type Leftovers = typeof Leftovers.Type;

export const NO_LEFTOVERS: Leftovers = { bells: null, dates: [], ended: null };

const KEY = "leftovers";

export class NotKept extends Schema.TaggedError<NotKept>()("NotKept", {
  cause: Schema.Defect(),
}) {}

/**
 * Bells without a weekday, and dates that nobody can read yet. A draft of Genta holds only finished
 * things. The page keeps the others itself, because closing the window ends the page.
 */
export class Undated extends Context.Service<
  Undated,
  {
    readonly read: Effect.Effect<Leftovers>;
    /** Changes the named parts, and leaves the others. */
    readonly keep: (parts: Partial<Leftovers>) => Effect.Effect<void, NotKept>;
  }
>()("@genta/ui/undated/Undated") {
  static readonly layer = Layer.effect(
    Undated,
    Effect.gen(function* () {
      const store = KeyValueStore.toSchemaStore(yield* KeyValueStore.KeyValueStore, Leftovers);
      const read = store.get(KEY).pipe(
        Effect.flatMap(Effect.fromOption),
        // Another version of Genta may have written it. Without it, only a list is lost that nobody
        // made live.
        Effect.orElseSucceed(() => NO_LEFTOVERS),
      );
      return Undated.of({
        read,
        keep: Effect.fnUntraced(
          function* (parts) {
            const next = { ...(yield* read), ...parts };
            const isEmpty = next.bells === null && next.dates.length === 0 && next.ended === null;
            yield* isEmpty ? store.remove(KEY) : store.set(KEY, next);
          },
          Effect.mapError((cause) => new NotKept({ cause })),
        ),
      });
    }),
  );
}
