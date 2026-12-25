import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";

import { SoundFile, Volume } from "../src/bells/soundPlayer.ts";
import { type App, measure, powershell, rendererEnds, userDataDir, waitFor } from "./smokeApp.ts";
import { type SpeakerMeter, switchSpeakers } from "./windowsSpeaker.ts";

// `afinfo` reads this length from the file.
export const BELL_MS = 8490;
// The file starts and ends with silence.
const AUDIBLE_MS = 8256;
export const SPEAKER_LAG_MS = 500;
const LOUD = Volume.make(100);

const turnSpeakers = async (meter: SpeakerMeter, on: boolean) => {
  powershell(switchSpeakers(on));
  await waitFor(`the speaker to turn ${on ? "on" : "off"}`, async () =>
    meter.hasSpeaker() === on ? true : undefined,
  );
};

/** Turns the speakers back on also when the check fails, because the computer outlives it. */
export const withoutSpeakers = async <A>(meter: SpeakerMeter, check: () => Promise<A>) => {
  try {
    await turnSpeakers(meter, false);
    return await check();
  } finally {
    await turnSpeakers(meter, true);
  }
};

export const checkSounds = async (app: App, meter: SpeakerMeter | undefined) => {
  const { send, replyIs, pid } = app;
  const soundsDir = NodePath.join(userDataDir, "sounds");
  const bell = NodePath.join(import.meta.dirname, "../src/sound/assets/bell.mp3");
  NodeFS.mkdirSync(soundsDir);
  // A URL gives `#` and `%` a meaning, and a file name does not.
  NodeFS.copyFileSync(bell, NodePath.join(soundsDir, "Bel #1 50%.mp3"));
  NodeFS.writeFileSync(NodePath.join(soundsDir, "damaged.mp3"), Buffer.alloc(50_000, "genta"));

  const staysSilent = (since: number, what: string) => {
    if (meter?.firstSoundAfter(since) !== undefined) throw new Error(`${what} made a sound.`);
  };

  const cold = send({ _tag: "Ready", sound: null });
  const coldReady = await replyIs("Ready");
  const loaded = await measure("Sound window open, bell loaded", pid);
  staysSilent(cold, "Getting a bell ready");
  send({ _tag: "Stop" });
  await replyIs("Interrupted");
  await rendererEnds(pid, "the sound window to end");
  const after = await measure("In the tray, after a sound", pid);
  console.log(`ok: a bell gets ready without a sound (${coldReady - cold} ms, first time)`);

  send({ _tag: "Warm" });
  await replyIs("Warm");
  const asked = send({ _tag: "Play", sound: null, volume: LOUD });
  const started = await replyIs("Ready");
  const played = (await replyIs("Rang")) - started;
  if (played < BELL_MS - 100 || played > BELL_MS + 1500) {
    throw new Error(`The bell played for ${played} ms, and its file lasts ${BELL_MS} ms.`);
  }
  const heard = meter?.firstSoundAfter(asked);
  if (meter !== undefined && heard === undefined) throw new Error("The speaker stayed silent.");
  console.log(
    `ok: the bell plays to its end (${played} ms, ready after ${started - asked} ms` +
      `${heard === undefined ? "" : `, first sound after ${heard - asked} ms`})`,
  );

  // Windows still plays the last moments that Chromium gave it.
  await NodeTimersPromises.setTimeout(SPEAKER_LAG_MS);
  const last = meter?.lastSound();
  if (heard !== undefined && last !== undefined && last - heard < AUDIBLE_MS - 100) {
    throw new Error(`The speaker had sound for ${last - heard} ms, not ${AUDIBLE_MS} ms.`);
  }
  const refused = Date.now();
  send({ _tag: "Ready", sound: SoundFile.make("missing.mp3") });
  await replyIs("SoundUnplayable");
  send({ _tag: "Ready", sound: SoundFile.make("damaged.mp3") });
  await replyIs("SoundUnplayable");
  app.child.send({ _tag: "Ready", sound: "../settings.json" });
  await replyIs("SchemaError");
  await NodeTimersPromises.setTimeout(SPEAKER_LAG_MS);
  staysSilent(refused, "An unplayable sound");
  console.log("ok: a missing file, a damaged file, and a path are refused without a sound");

  const interrupted = send({ _tag: "Play", sound: SoundFile.make("Bel #1 50%.mp3"), volume: LOUD });
  await replyIs("Ready");
  await NodeTimersPromises.setTimeout(2000);
  if (meter !== undefined && meter.firstSoundAfter(interrupted) === undefined) {
    throw new Error("There was no sound to interrupt.");
  }
  const stopped = send({ _tag: "Stop" });
  await replyIs("Interrupted");
  await NodeTimersPromises.setTimeout(2000);
  staysSilent(stopped + SPEAKER_LAG_MS, "An interrupted bell");
  console.log("ok: an interrupt stops a sound from the sounds folder");

  const muffled = send({ _tag: "Play", sound: null, volume: Volume.make(0) });
  await replyIs("Ready");
  await NodeTimersPromises.setTimeout(2000);
  staysSilent(muffled, "A bell at volume 0");
  send({ _tag: "Stop" });
  await replyIs("Interrupted");
  console.log("ok: a bell at volume 0 makes no sound");

  if (meter !== undefined) {
    send({ _tag: "Play", sound: null, volume: LOUD });
    await replyIs("Ready");
    await NodeTimersPromises.setTimeout(2000);
    await withoutSpeakers(meter, async () => {
      await replyIs("PlayerFailed");
      send({ _tag: "Ready", sound: null });
      await replyIs("NoSpeaker");
    });
    send({ _tag: "Play", sound: null, volume: LOUD });
    await replyIs("Ready");
    await replyIs("Rang");
    console.log("ok: a lost speaker fails the bell, and one that returns works again");
  }
  return [loaded, after];
};
