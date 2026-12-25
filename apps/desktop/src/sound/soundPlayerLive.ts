import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Electron from "electron";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Electron takes plain Node paths.
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import {
  NoSpeaker,
  PlayerFailed,
  type Sound,
  SoundPlayer,
  SoundUnplayable,
  type Volume,
} from "../bells/soundPlayer.ts";
import { SoundEvent } from "./soundEvent.ts";

// The same path in a checkout and in the installed app.
const assets = NodePath.join(__dirname, "../src/sound/assets");

// Long enough for an old computer to start the window from a busy disk, and short enough to try
// again within the bell's minute.
const PATIENCE = "15 seconds";

const decodeEvent = Schema.decodeUnknownEffect(SoundEvent);

/** Where Genta keeps the sounds that a person brought in. */
export const soundsFolder = () => NodePath.join(Electron.app.getPath("userData"), "sounds");

const soundUrl = (sound: Sound) => {
  const file =
    sound === null ? NodePath.join(assets, "bell.mp3") : NodePath.join(soundsFolder(), sound);
  return NodeURL.pathToFileURL(file).href;
};

const openWindow = Effect.acquireRelease(
  Effect.try({
    try: () => {
      const window = new Electron.BrowserWindow({
        show: false,
        webPreferences: {
          preload: NodePath.join(__dirname, "sound/preload.cjs"),
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          backgroundThrottling: false,
          autoplayPolicy: "no-user-gesture-required",
        },
      });
      window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      window.webContents.on("will-navigate", (event) => event.preventDefault());
      return window;
    },
    catch: (cause) => new PlayerFailed({ cause }),
  }),
  (window) => Effect.sync(() => window.destroy()),
);

const ready = Effect.fn("SoundPlayer.ready")(function* (sound: Sound) {
  const window = yield* openWindow;
  const events = yield* Queue.unbounded<unknown, PlayerFailed>();
  const fail = (cause: unknown) =>
    Queue.failCauseUnsafe(events, Cause.fail(new PlayerFailed({ cause })));
  window.webContents.ipc.on("sound", (_event, message: unknown) => {
    Queue.offerUnsafe(events, message);
  });
  window.webContents.on("render-process-gone", (_event, details) => fail(details));
  window.once("closed", () => fail("The sound window is closed."));

  const nextEvent = Queue.take(events).pipe(
    Effect.flatMap(decodeEvent),
    Effect.catchTags({ SchemaError: (cause) => Effect.fail(new PlayerFailed({ cause })) }),
    Effect.timeoutOrElse({
      duration: PATIENCE,
      orElse: () => Effect.fail(new PlayerFailed({ cause: "The sound window went quiet." })),
    }),
  );

  window
    .loadFile(NodePath.join(assets, "index.html"), { query: { sound: soundUrl(sound) } })
    .catch(fail);
  const first = yield* nextEvent;
  if (first._tag === "NoSpeaker") return yield* new NoSpeaker();
  if (first._tag === "Broken") return yield* new SoundUnplayable({ cause: first.reason });

  const play = (volume: Volume) =>
    Effect.suspend(() => {
      if (window.isDestroyed()) {
        return Effect.fail(new PlayerFailed({ cause: "The sound window is closed." }));
      }
      window.webContents.send("play", volume);
      return nextEvent.pipe(
        Effect.repeat({ while: (event) => event._tag === "Playing" }),
        Effect.flatMap((event) =>
          event._tag === "Ended" ? Effect.void : Effect.fail(new PlayerFailed({ cause: event })),
        ),
      );
    }).pipe(
      // Without the window there is no sound, even when its page no longer answers.
      Effect.onInterrupt(() => Effect.sync(() => window.destroy())),
    );
  return { play };
});

export const soundPlayerLive = Layer.succeed(SoundPlayer, {
  // The first sound after a start is slow, because Chromium starts its audio service for it.
  warm: ready(null).pipe(Effect.scoped, Effect.asVoid),
  ready,
});
