import * as ByteSize from "effect/ByteSize";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
// The snapshot shows the folder and the database at one moment, so its look at the folder cannot
// wait for an asynchronous file system.
// oxlint-disable-next-line effecttsgo/node-builtin-import -- see above
import * as NodeFS from "node:fs";

import { SoundFile } from "../bells/soundPlayer.ts";
import { SoundRefused } from "../screen/contract.ts";

/** What the file window offers. The player has the last word on every file. */
export const SOUND_TYPES = ["mp3", "wav", "m4a", "aac", "ogg", "opus", "flac"];

// About nine minutes of WAV, or more than an hour of MP3.
export const LARGEST = ByteSize.mebibytes(100);

/** A copy that nobody has checked yet. Its type stays, because the player goes by it. */
const INCOMING = ".genta-incoming";

const isSoundFile = Schema.is(SoundFile);

// Windows takes `Bel.mp3` and `bel.mp3` for one file.
const isSameText = (one: string, other: string) => one.toLowerCase() === other.toLowerCase();

// Windows can hold a file for a moment after the window that played it is gone.
const untilFree = <A, E, R>(use: Effect.Effect<A, E, R>) =>
  Effect.retry(use, { schedule: Schedule.spaced("100 millis"), times: 50 });

/** The sounds that a person brought in. Each is a file of its own in Genta's folder. */
export class SoundFolder extends Context.Service<
  SoundFolder,
  {
    /** The sounds that are there now, by name. It looks again at every call. */
    readonly sounds: Effect.Effect<ReadonlyArray<SoundFile>>;
    /**
     * Copies a file into the folder, and gives the name of the copy. `check` gets the copy before
     * anything else can see it. A sound of `lost` has a name that a bell still uses and no file, so
     * a file with that name brings it back.
     */
    readonly bringIn: <E>(options: {
      readonly file: string;
      readonly lost: ReadonlyArray<SoundFile>;
      readonly check: (copy: SoundFile) => Effect.Effect<void, E>;
    }) => Effect.Effect<SoundFile, E | SoundRefused | PlatformError.PlatformError>;
    readonly remove: (sound: SoundFile) => Effect.Effect<void, PlatformError.PlatformError>;
  }
>()("genta/sound/SoundFolder") {
  static readonly layer = (folder: string) =>
    Layer.effect(
      SoundFolder,
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const oneAtATime = yield* Semaphore.make(1);

        const at = (name: string) => path.join(folder, name);
        const typeOf = (name: string) => path.extname(name).slice(1).toLowerCase();
        const remove = (name: string) => untilFree(fs.remove(at(name), { force: true }));

        const sounds = Effect.try({
          try: () => NodeFS.readdirSync(folder),
          catch: () => undefined,
        }).pipe(
          // The first sound makes the folder. Genta can play nothing from a folder that it cannot
          // read, so every sound in use then shows as missing.
          Effect.orElseSucceed(() => []),
          Effect.map((names: ReadonlyArray<string>) =>
            names
              .filter(isSoundFile)
              .filter((name) => SOUND_TYPES.includes(typeOf(name)) && !name.startsWith(INCOMING))
              .toSorted(),
          ),
        );

        /** Reads piece by piece, because two large sounds would fill the memory of an old computer. */
        const hasSameContent = Effect.fnUntraced(function* (one: string, other: string) {
          const [first, second] = [yield* fs.stat(one), yield* fs.stat(other)];
          if (!ByteSize.equals(first.size, second.size)) return false;
          const difference = yield* Stream.zipWith(
            fs.stream(one),
            fs.stream(other),
            (left, right) => Buffer.compare(left, right),
          ).pipe(
            Stream.filter((order) => order !== 0),
            Stream.runHead,
          );
          return Option.isNone(difference);
        });

        /**
         * A new file never replaces one that is there, because that would change what rings before
         * anybody publishes. The same file twice stays one sound.
         */
        const placeFor = Effect.fnUntraced(function* (
          name: string,
          copy: string,
          lost: ReadonlyArray<SoundFile>,
        ) {
          const present = yield* sounds;
          const { name: base, ext } = path.parse(name);
          for (let count = 1; ; count += 1) {
            const free = count === 1 ? base : `${base} (${count})`;
            const back = lost.find((sound) => isSameText(sound, `${free}${ext}`));
            if (back !== undefined) return { sound: back, isThere: false };
            // The screen shows a sound without its type, so the type does not tell two sounds apart.
            const holder = [...present, ...lost].find((sound) =>
              isSameText(path.parse(sound).name, free),
            );
            if (holder === undefined) {
              return { sound: SoundFile.make(`${free}${ext}`), isThere: false };
            }
            if (present.includes(holder) && (yield* hasSameContent(at(holder), at(copy)))) {
              return { sound: holder, isThere: true };
            }
          }
        });

        return SoundFolder.of({
          sounds,
          bringIn: Effect.fn("SoundFolder.bringIn")(
            function* ({ file, lost, check }) {
              const name = path.basename(file);
              if (!isSoundFile(name)) return yield* new SoundRefused({ why: "bad-name" });
              if (!SOUND_TYPES.includes(typeOf(name))) {
                return yield* new SoundRefused({ why: "unplayable" });
              }
              const { size } = yield* fs.stat(file);
              if (ByteSize.isGreaterThan(size, LARGEST)) {
                return yield* new SoundRefused({ why: "too-large" });
              }

              const copy = SoundFile.make(`${INCOMING}.${typeOf(name)}`);
              yield* fs.makeDirectory(folder, { recursive: true });
              // Genta may have died with an older copy.
              yield* Effect.acquireRelease(remove(copy), () => Effect.ignore(remove(copy)));
              yield* fs.copyFile(file, at(copy));
              yield* check(copy);
              const { sound, isThere } = yield* placeFor(name, copy, lost);
              if (!isThere) yield* untilFree(fs.rename(at(copy), at(sound)));
              return sound;
            },
            Effect.scoped,
            (bringing) => oneAtATime.withPermit(bringing),
          ),
          remove,
        });
      }),
    );
}
