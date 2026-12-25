import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Schema from "effect/Schema";

import { Row } from "./editing.ts";

const Rows = Schema.Array(Row);
type Rows = typeof Rows.Type;

const KEY = "undated-bells";

export class NotKept extends Schema.TaggedError<NotKept>()("NotKept", {
  cause: Schema.Defect(),
}) {}

/**
 * The bells that wait for a weekday. A draft of Genta is a week, so it has no place for them. The
 * page keeps them itself, because closing the window ends the page.
 */
export class Undated extends Context.Service<
  Undated,
  {
    readonly read: Effect.Effect<Rows>;
    readonly keep: (rows: Rows) => Effect.Effect<void, NotKept>;
  }
>()("@genta/ui/undated/Undated") {
  static readonly layer = Layer.effect(
    Undated,
    Effect.gen(function* () {
      const store = KeyValueStore.toSchemaStore(yield* KeyValueStore.KeyValueStore, Rows);
      return Undated.of({
        read: store.get(KEY).pipe(
          Effect.flatMap(Effect.fromOption),
          // Another version of Genta may have written it. Without it, only a list is lost that
          // nobody made live.
          Effect.orElseSucceed(() => []),
        ),
        keep: (rows) =>
          (rows.length === 0 ? store.remove(KEY) : store.set(KEY, rows)).pipe(
            Effect.mapError((cause) => new NotKept({ cause })),
          ),
      });
    }),
  );
}
