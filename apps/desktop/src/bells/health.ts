import * as Schema from "effect/Schema";

/** Whether the last look at the clock worked. */
export const Health = Schema.TaggedUnion({
  Working: {},
  Failing: { since: Schema.DateTimeUtcFromMillis, why: Schema.String },
});
export type Health = typeof Health.Type;
