import * as Schema from "effect/Schema";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";

import { addMinutes, timeOf } from "../src/bells/localTime.ts";
import { everyDay } from "../src/bells/schedule.ts";
import { SoundFile } from "../src/bells/soundPlayer.ts";
import { Reply } from "../src/screen/bridge.ts";
import { type Snapshot, SoundCommand } from "../src/screen/contract.ts";
import {
  type App,
  askPage,
  closeWindow,
  launchAgain,
  openPage,
  rendererEnds,
  sleepUntil,
  userDataDir,
  waitFor,
} from "./smokeApp.ts";
import { expectRing, MINUTE_MS, ringBecomes } from "./smokeBells.ts";
import { commandFromPage, lastUpdate, subscribePage } from "./smokeBridge.ts";
import { BELL_MS, SPEAKER_LAG_MS } from "./smokeSounds.ts";
import type { SpeakerMeter } from "./windowsSpeaker.ts";

// Much shorter than the bell that ships with Genta, so the meter can tell the two apart.
export const TONE_MS = 3000;
// Publishing takes a moment, and Genta opens the player in the minute before a bell.
const HEAD_START_MS = 15_000;
const SAMPLE_RATE = 22_050;

// A URL gives `#` and `%` a meaning, and a file name does not.
const NAME = SoundFile.make("Nada #1 50%.wav");

export const makeTone = () => {
  const samples = Math.round((SAMPLE_RATE * TONE_MS) / 1000);
  const wav = Buffer.alloc(44 + samples * 2);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(36 + samples * 2, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  // Plain samples, one channel.
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(SAMPLE_RATE, 24);
  wav.writeUInt32LE(SAMPLE_RATE * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(samples * 2, 40);
  for (let place = 0; place < samples; place += 1) {
    const height = Math.sin((2 * Math.PI * 440 * place) / SAMPLE_RATE);
    wav.writeInt16LE(Math.round(height * 16_000), 44 + place * 2);
  }
  return wav;
};

const encodeCommand = Schema.encodeSync(Schema.fromJsonString(SoundCommand));
const decodeReply = Schema.decodeSync(Schema.fromJsonString(Reply));

const askAboutSound = async (app: App, command: SoundCommand) =>
  decodeReply(
    await askPage(app, `window.genta.run(${encodeCommand(command)}).then(JSON.stringify)`),
  );

const soundCommand = async (app: App, command: SoundCommand) => {
  const reply = await askAboutSound(app, command);
  if (reply._tag !== "Done") throw new Error(`${command._tag} ended as ${JSON.stringify(reply)}.`);
};

/** Needs a page that listens. */
export const shows = (app: App, what: string, holds: (snapshot: Snapshot) => boolean) =>
  waitFor(`the window to hear that ${what}`, async () => {
    const update = await lastUpdate(app);
    return update?._tag === "Snapshot" && holds(update.snapshot) ? true : undefined;
  });

const toneIn = ({ sounds }: Snapshot) => sounds.added.find(({ sound }) => sound === NAME);

/**
 * Brings a sound in through the test hook, because no script can drive the file window of Windows.
 * Everything after that goes through `window.genta`. Needs an open window and no bell in the next
 * minutes, and leaves an open window, no live bells, and the shipped bell as the usual sound.
 */
export const checkOwnSounds = async (app: App, meter: SpeakerMeter | undefined) => {
  const theirs = NodePath.join(userDataDir, "theirs");
  NodeFS.mkdirSync(theirs);
  const original = NodePath.join(theirs, NAME);
  const spare = NodePath.join(userDataDir, NAME);
  const broken = NodePath.join(theirs, "rusak.mp3");
  NodeFS.writeFileSync(original, makeTone());
  NodeFS.copyFileSync(original, spare);
  NodeFS.writeFileSync(broken, Buffer.alloc(50_000, "genta"));

  const staysSilentAfter = async (time: number, what: string) => {
    await NodeTimersPromises.setTimeout(2000);
    if (meter?.firstSoundAfter(time + SPEAKER_LAG_MS) !== undefined) {
      throw new Error(`${what} did not silence the speaker.`);
    }
  };
  const isHeard = async (since: number, what: string) => {
    await NodeTimersPromises.setTimeout(1000);
    if (meter !== undefined && meter.firstSoundAfter(since) === undefined) {
      throw new Error(`${what} made no sound.`);
    }
  };

  await NodeTimersPromises.setTimeout(SPEAKER_LAG_MS);
  const quietSince = Date.now();
  app.send({ _tag: "AddSound", file: broken });
  await app.replyIs("SoundRefused");
  app.send({ _tag: "AddSound", file: original });
  await app.replyIs(`Added ${NAME}`);
  app.send({ _tag: "AddSound", file: original });
  await app.replyIs(`Added ${NAME}`);
  NodeFS.rmSync(theirs, { recursive: true });
  await subscribePage(app);
  await shows(app, "the sound is there", (now) => toneIn(now)?.isMissing === false);
  if (meter?.firstSoundAfter(quietSince) !== undefined) {
    throw new Error("Bringing in a sound made a sound.");
  }
  console.log("ok: Genta keeps a copy of a sound, and refuses a damaged one, without a sound");

  await soundCommand(app, { _tag: "ChooseUsualSound", sound: NAME });
  await shows(
    app,
    "the usual sound waits",
    ({ sounds: { usual } }) => usual.live === null && usual.draft === NAME,
  );
  const rungAt = Date.now();
  await commandFromPage(app, { _tag: "RingNow" });
  await isHeard(rungAt, "RingNow");
  // The shipped bell still plays when the other sound would be over.
  await NodeTimersPromises.setTimeout(TONE_MS);
  await shows(app, "the shipped bell plays", ({ sounding }) => sounding);
  if (Date.now() - rungAt > BELL_MS) throw new Error("The window answered too late to compare.");
  const beforeStop = Date.now();
  if (meter !== undefined && meter.firstSoundAfter(beforeStop - 500) === undefined) {
    throw new Error("A usual sound that nobody published plays already.");
  }
  await commandFromPage(app, { _tag: "Stop" });
  await staysSilentAfter(Date.now(), "Stop");
  console.log("ok: a usual sound that waits changes nothing that rings");

  const left = MINUTE_MS - (Date.now() % MINUTE_MS);
  if (left < HEAD_START_MS) await NodeTimersPromises.setTimeout(left + 100);
  const start = Math.ceil(Date.now() / MINUTE_MS) * MINUTE_MS;
  const minute = addMinutes(await app.clock(), 1);
  const bells = [{ time: timeOf(minute), name: "Suara biasa", sound: null }];
  await commandFromPage(app, { _tag: "SaveDraft", week: everyDay(() => bells) });
  const published = Date.now();
  await commandFromPage(app, { _tag: "Publish" });
  await shows(app, "the usual sound is live", ({ sounds: { usual } }) => usual.live === NAME);
  await sleepUntil(start);
  await ringBecomes(app, minute, "rang");
  const took = Date.now() - start;
  // The problem would say that the shipped bell stood in.
  await expectRing(app, { minute, status: "rang", problem: null });
  await NodeTimersPromises.setTimeout(SPEAKER_LAG_MS);
  let length = "";
  if (meter === undefined) {
    if (took > BELL_MS) throw new Error(`The bell took ${took} ms, as long as the shipped one.`);
  } else {
    const [first, last] = [meter.firstSoundAfter(published), meter.lastSound()];
    if (first === undefined || last === undefined || first < start) {
      throw new Error(`The minute began at ${start}, and the first sound came at ${first}.`);
    }
    // The meter hears a little more than the file has. The shipped bell sounds for over eight seconds.
    if (last - first < TONE_MS - 100 || last - first > TONE_MS + 2000) {
      throw new Error(`The bell sounded for ${last - first} ms, and its file for ${TONE_MS} ms.`);
    }
    length = ` (${last - first} ms of sound, and the shipped bell has ${BELL_MS} ms)`;
  }
  console.log(`ok: after a publish, the next bell plays the new usual sound${length}`);

  const heardAt = Date.now();
  await soundCommand(app, { _tag: "HearSound", sound: NAME });
  await shows(app, "the sound is heard", ({ sounds }) => sounds.heard?.sound === NAME);
  await isHeard(heardAt, "HearSound");
  await soundCommand(app, { _tag: "HearSound", sound: null });
  const secondAt = Date.now();
  await shows(app, "the other one is heard", ({ sounds }) => sounds.heard?.sound === null);
  await isHeard(secondAt + SPEAKER_LAG_MS, "The second HearSound");
  await commandFromPage(app, { _tag: "Stop" });
  await shows(app, "nothing is heard", ({ sounds, sounding }) => !sounding && !sounds.heard);
  await staysSilentAfter(Date.now(), "Stop");
  console.log("ok: a person hears a sound, hears another in its place, and stops it");

  const refused = await askAboutSound(app, { _tag: "RemoveSound", sound: NAME });
  if (refused._tag !== "Refused" || refused.why !== "in-use") {
    throw new Error(`Removing a sound in use ended as ${JSON.stringify(refused)}.`);
  }
  NodeFS.rmSync(NodePath.join(userDataDir, "sounds", NAME));
  await shows(app, "the file is lost", (now) => {
    const tone = toneIn(now);
    return tone?.isMissing === true && tone.bells.live === 7;
  });
  app.send({ _tag: "AddSound", file: spare });
  await app.replyIs(`Added ${NAME}`);
  await shows(app, "the file is back", (now) => toneIn(now)?.isMissing === false);
  console.log("ok: a sound in use stays, and the window shows a lost file until it is added again");

  await soundCommand(app, { _tag: "HearSound", sound: null });
  await NodeTimersPromises.setTimeout(1000);
  const page = await openPage(app.address);
  if (page === undefined) throw new Error("Genta has no open window.");
  await closeWindow(app, page.id);
  // The hidden window of the sound is a renderer too.
  await rendererEnds(app.pid, "the window and its sound to end");
  await staysSilentAfter(Date.now(), "Closing the window");
  console.log("ok: a sound that is heard ends with the window");

  await launchAgain(app);
  await soundCommand(app, { _tag: "ChooseUsualSound", sound: null });
  await commandFromPage(app, { _tag: "SaveDraft", week: everyDay(() => []) });
  await commandFromPage(app, { _tag: "Publish" });
  await soundCommand(app, { _tag: "HearSound", sound: NAME });
  await soundCommand(app, { _tag: "RemoveSound", sound: NAME });
  await subscribePage(app);
  await shows(app, "the sound is gone", (now) => toneIn(now) === undefined);
  console.log("ok: a sound that nothing uses can be removed, right after it was heard");
};
