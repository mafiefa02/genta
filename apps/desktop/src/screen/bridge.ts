import * as Schema from "effect/Schema";

import { SoundFile } from "../bells/soundPlayer.ts";
import { Command, CommandFailed, Snapshot, SoundCommand, SoundRefused } from "./contract.ts";

// The page of the window imports this file too, so it follows the rule at the top of contract.ts.

/** What the main process tells the window: about once a second, and after every command. */
export const Update = Schema.TaggedUnion({
  Snapshot: { snapshot: Snapshot },
  /** The database cannot be read, so Genta knows nothing that it could show. */
  Unreadable: {},
});
export type Update = typeof Update.Type;

/** How a command ended. Only a `SoundCommand` gets the last three. */
export const Reply = Schema.TaggedUnion({
  Done: {},
  Failed: { reason: CommandFailed.fields.reason },
  /** The name that `AddSound` gave the sound. */
  Added: { sound: SoundFile },
  Refused: { why: SoundRefused.fields.why },
  /** The person closed the file window without a file. */
  Cancelled: {},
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

/** The same bridge for a page that knows the sounds too. `window.genta` is this one. */
export type SoundBridge = Omit<Bridge, "run"> & {
  readonly run: (
    command: typeof Command.Encoded | typeof SoundCommand.Encoded,
  ) => Promise<typeof Reply.Encoded>;
};
