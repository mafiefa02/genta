import * as Schema from "effect/Schema";

import { Command, CommandFailed, Snapshot } from "./contract.ts";

// The page of the window imports this file too, so it follows the rule at the top of contract.ts.

/** What the main process tells the window: about once a second, and after every command. */
export const Update = Schema.TaggedUnion({
  Snapshot: { snapshot: Snapshot },
  /** The database cannot be read, so Genta knows nothing that it could show. */
  Unreadable: {},
});
export type Update = typeof Update.Type;

/** How a command ended. */
export const Reply = Schema.TaggedUnion({
  Done: {},
  Failed: { reason: CommandFailed.fields.reason },
});
export type Reply = typeof Reply.Type;

/**
 * What the preload puts on `window.genta`. Every value crosses in its encoded form, which is plain
 * JSON. The page encodes a command and decodes what it receives, and the main process does the
 * reverse.
 */
export type Bridge = {
  readonly run: (command: typeof Command.Encoded) => Promise<typeof Reply.Encoded>;
  /** The first update comes at once. The result stops the updates. */
  readonly subscribe: (listener: (update: typeof Update.Encoded) => void) => () => void;
};
