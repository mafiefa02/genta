import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";

import { addMinutes, dateOf, type LocalMinute } from "../src/bells/localTime.ts";
import { SoundFile } from "../src/bells/soundPlayer.ts";
import { PAGE_BACKGROUND } from "../src/pageBackground.ts";
import type { Snapshot } from "../src/screen/contract.ts";
import { openScreen, type ScreenPage } from "./screenPage.ts";
import {
  type App,
  closeWindow,
  isWindows,
  launchAgain,
  rendererEnds,
  savePicture,
  sleepUntil,
  userDataDir,
  waitFor,
} from "./smokeApp.ts";
import { MINUTE_MS } from "./smokeBells.ts";
import { subscribePage } from "./smokeBridge.ts";
import { makeTone, TONE_MS } from "./smokeOwnSounds.ts";
import { dayName, shownSnapshot, shownTime, typeIntoBell } from "./smokeScreen.ts";
import { BELL_MS, SPEAKER_LAG_MS } from "./smokeSounds.ts";
import { saveWindowPicture, switchTheme } from "./windowsLook.ts";
import type { SpeakerMeter } from "./windowsSpeaker.ts";

const NAME = "Lagu istirahat";
const FILE = SoundFile.make(`${NAME}.wav`);
// Three bells, a sound for one of them, another usual sound, and pictures of both.
const TIME_TO_TYPE_MS = 50_000;

const USUAL = /^Suara biasa:/;
const WAITS = `Belum berlaku: suara “${NAME}”.`;
/** The left side marks the sound that it shows, because another one still rings. */
const STILL_RINGS = "Belum berlaku.";

/** Saves a state in light and dark. An open list closes when the page hides, so nothing hides it. */
export const savePictures = async (
  app: App,
  screen: ScreenPage,
  state: string,
  show: () => Promise<void> = () => Promise.resolve(),
) => {
  for (const theme of ["light", "dark"] as const) {
    const restore = isWindows ? switchTheme(theme) : undefined;
    try {
      // oxlint-disable-next-line eslint/no-await-in-loop -- the computer has one theme at a time
      if (!isWindows) await screen.pretendTheme(theme);
      // oxlint-disable-next-line eslint/no-await-in-loop -- see above
      await waitFor(`the ${theme} page background`, async () =>
        (await screen.pageBackground()) === PAGE_BACKGROUND[theme] ? true : undefined,
      );
      // oxlint-disable-next-line eslint/no-await-in-loop -- see above
      await show();
      // oxlint-disable-next-line eslint/no-await-in-loop -- see above
      const picture = await screen.picture();
      savePicture(`${state}-${theme}`, (file) => NodeFS.writeFileSync(file, picture));
      if (isWindows) {
        savePicture(`${state}-${theme}-window`, (file) => saveWindowPicture(app.pid, file));
      }
    } finally {
      restore?.();
    }
  }
};

export const says = (screen: ScreenPage, text: string) =>
  waitFor(`the screen to say "${text}"`, async () =>
    (await screen.evaluate("document.body.innerText")).includes(text) ? true : undefined,
  );

const saysNoMore = (screen: ScreenPage, text: string) =>
  waitFor(`the screen to stop saying "${text}"`, async () =>
    (await screen.evaluate("document.body.innerText")).includes(text) ? undefined : true,
  );

/** Waits until the bell in the list has this sound beside its name. */
const rowNames = (screen: ScreenPage, bell: string, sound: string) =>
  waitFor(`the list to show ${sound} beside ${bell}`, async () => {
    const isThere = await screen.evaluate(
      `String([...document.querySelectorAll("li")].some((row) =>
         ${JSON.stringify([bell, sound])}.every((text) => row.innerText.includes(text))))`,
    );
    return isThere === "true" ? true : undefined;
  });

const nextMinutes = async (app: App) => {
  const now = await app.clock();
  const nextStart = (Math.floor(Date.now() / MINUTE_MS) + 1) * MINUTE_MS;
  const wait = nextStart - Date.now() < TIME_TO_TYPE_MS ? 1 : 0;
  const both = { minute: addMinutes(now, 1 + wait), start: nextStart + wait * MINUTE_MS };
  const later = { minute: addMinutes(both.minute, 1), start: both.start + MINUTE_MS };
  if (dateOf(now) === dateOf(later.minute)) return { both, later };
  // The list shows one day.
  console.log(`It is ${now}. The bells need one day, so they wait for the next one.`);
  await sleepUntil(later.start);
  return nextMinutes(app);
};

/** Waits until these bells of one minute rang, one after the other, and nothing stood in for them. */
const allRang = async (app: App, minute: LocalMinute, names: ReadonlyArray<string>) => {
  const wanted = names.map((name) => `${name} rang null`).join(", ");
  let seen = "nothing";
  try {
    await waitFor(`the bells of ${minute}`, async () => {
      const { rings } = await app.report(dateOf(minute));
      seen = rings
        .filter((ring) => ring.minute === minute)
        .map(({ name, status, problem }) => `${name} ${status} ${problem}`)
        .join(", ");
      return seen === wanted ? true : undefined;
    });
  } catch (cause) {
    throw new Error(`Genta recorded ${seen}, and not ${wanted}.`, { cause });
  }
};

type Length = { readonly start: number; readonly shortest: number; readonly longest: number };

/** Checks how long the speaker had a sound. Without a meter, the record tells the time. */
const checkLength = async (
  meter: SpeakerMeter | undefined,
  { start, shortest, longest }: Length,
) => {
  const recorded = Date.now() - start;
  if (meter === undefined) {
    if (recorded > longest) throw new Error(`The bells took ${recorded} ms, and not ${longest}.`);
    return "no sound measured";
  }
  await NodeTimersPromises.setTimeout(SPEAKER_LAG_MS);
  const [first, last] = [meter.firstSoundAfter(start), meter.lastSound()];
  const length = first === undefined || last === undefined ? 0 : last - first;
  if (length < shortest || length > longest) {
    throw new Error(`The speaker had ${length} ms of sound, and not ${shortest} to ${longest}.`);
  }
  return `${length} ms of sound`;
};

/** Hears a sound with `press`, and ends it with the button `stop` before it is over. */
const hearAndStop = async (
  screen: ScreenPage,
  meter: SpeakerMeter | undefined,
  { sound, stop }: { readonly sound: string; readonly stop: string },
) => {
  const pressed = Date.now();
  await screen.click("button", `Dengarkan ${sound}`);
  await screen.find("heading", `${sound} sedang diputar`);
  await NodeTimersPromises.setTimeout(700);
  if (meter !== undefined && meter.firstSoundAfter(pressed) === undefined) {
    throw new Error(`Nobody heard ${sound}.`);
  }
  await screen.click("button", stop);
  await screen.find("button", "Bunyikan bel");
  const stopped = Date.now();
  await NodeTimersPromises.setTimeout(2000);
  if (meter?.firstSoundAfter(stopped + SPEAKER_LAG_MS) !== undefined) {
    throw new Error(`${stop} did not silence the speaker.`);
  }
  // A click that also rang the bell would have turned the button into "Hentikan bel".
  await screen.find("button", "Bunyikan bel");
};

/** Hears sounds from both lists. Needs an open editor with an untouched bell. */
const checkHearing = async (app: App, screen: ScreenPage, meter: SpeakerMeter | undefined) => {
  await NodeTimersPromises.setTimeout(SPEAKER_LAG_MS);
  const quietSince = Date.now();
  await screen.click("button", USUAL);
  await screen.find("button", `Hapus suara ${NAME}`);
  await savePictures(app, screen, "sounds-list");
  if (meter?.firstSoundAfter(quietSince) !== undefined) {
    throw new Error("A list of sounds played by itself.");
  }
  await hearAndStop(screen, meter, { sound: "Bel bawaan", stop: "Hentikan Bel bawaan" });
  await screen.click("button", /^Suara bel baru/);
  await hearAndStop(screen, meter, { sound: NAME, stop: "Hentikan suara" });
  await savePictures(app, screen, "sound-heard", async () => {
    await screen.click("button", `Dengarkan ${NAME}`);
    await screen.find("heading", `${NAME} sedang diputar`);
  });
  console.log(
    "ok: a person hears a sound from a list and stops it, in the list and on the left side, and no bell rings",
  );
};

/** Leaves bells without a weekday behind, and finds them again. Needs the editor of the first run. */
const checkUndated = async (app: App, screen: ScreenPage) => {
  await screen.click("button", "Tambah bel");
  await screen.type(/^Jam/, "07.00");
  await screen.pressEnter();
  await screen.type(/^Nama bel/, "Masuk");
  await screen.pressEnter();
  await says(screen, "Pilih hari untuk bel ini.");
  screen.close();
  await closeWindow(app, screen.pageId);
  await rendererEnds(app.pid, "the renderer to end");
  await launchAgain(app);

  const again = await openScreen(app);
  await subscribePage(app);
  await says(again, "1 bel belum punya hari.");
  await savePictures(app, again, "bell-without-day");
  if (!(await again.lacks("button", "Berlakukan"))) {
    throw new Error("A bell without a weekday can go live.");
  }
  await again.click("button", "Lanjutkan");
  await again.find("button", "Hapus Masuk 07.00");
  await again.click("button", "Batal");
  await again.find("heading", "Belum ada bel");
  await shownSnapshot(app, "there are no bells", ({ draft, live }) =>
    [draft, live].every((week) => Object.values(week).every((bells) => bells.length === 0)),
  );
  again.close();
  console.log("ok: a bell without a weekday survives a closed window, and cannot go live");
};

const usualIs =
  (live: SoundFile | null, draft: SoundFile | null) =>
  ({ sounds: { usual } }: Snapshot) =>
    usual.live === live && usual.draft === draft;

/**
 * Chooses sounds on the screen as a person does. Only the file comes in through the test hook,
 * because no script can drive the file window of Windows. Needs an open window, no live bells, and
 * the shipped bell as the usual sound, and leaves the same.
 */
export const checkSoundScreen = async (app: App, meter: SpeakerMeter | undefined) => {
  const tone = NodePath.join(userDataDir, FILE);
  NodeFS.writeFileSync(tone, makeTone());
  const bringIn = async () => {
    app.send({ _tag: "AddSound", file: tone });
    await app.replyIs(`Added ${FILE}`);
  };
  await bringIn();
  const screen = await openScreen(app);
  await subscribePage(app);
  await screen.click("button", "Tambah bel");
  await checkHearing(app, screen, meter);

  const { both, later } = await nextMinutes(app);
  await screen.click("button", dayName(both.minute));
  for (const bell of [
    { minute: both.minute, name: "Khusus" },
    { minute: both.minute, name: "Umum" },
    { minute: later.minute, name: "Nanti" },
  ]) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- a person types one bell at a time
    await screen.click("button", "Tambah bel");
    // oxlint-disable-next-line eslint/no-await-in-loop -- see above
    await typeIntoBell(screen, bell);
  }
  await screen.click("button", `Suara Khusus ${shownTime(both.minute)}: suara biasa`);
  await savePictures(app, screen, "sound-of-bell");
  await screen.click("button", NAME);
  await screen.find("button", `Suara Khusus ${shownTime(both.minute)}: ${NAME}`);
  await screen.click("button", "Berlakukan");
  await screen.find("button", "Ubah");
  await rowNames(screen, "Khusus", NAME);

  await screen.click("button", USUAL);
  await screen.click("button", NAME);
  await says(screen, WAITS);
  await says(screen, STILL_RINGS);
  await shownSnapshot(app, "the usual sound waits", usualIs(null, FILE));
  await savePictures(app, screen, "sound-waits");
  if (Date.now() >= both.start) throw new Error("The bells were ready too late.");
  await sleepUntil(both.start);
  await allRang(app, both.minute, ["Khusus", "Umum"]);
  // Two short tones would mean that the choice is live already, and two long bells that the bell
  // did not differ.
  const together = TONE_MS + BELL_MS;
  const first = await checkLength(meter, {
    start: both.start,
    shortest: together - 1500,
    longest: together + 3500,
  });
  await says(screen, WAITS);
  console.log(
    `ok: a bell plays the sound that a person gave it, and the next one still the shipped bell, because the new usual sound waits (${first})`,
  );

  await screen.click("button", "Berlakukan");
  await shownSnapshot(app, "the usual sound is live", usualIs(FILE, FILE));
  await saysNoMore(screen, WAITS);
  await saysNoMore(screen, STILL_RINGS);
  await rowNames(screen, "Umum", "Bel bawaan");
  await savePictures(app, screen, "sound-live");
  if (Date.now() >= later.start) throw new Error("The usual sound was live too late.");
  await sleepUntil(later.start);
  await allRang(app, later.minute, ["Nanti"]);
  const second = await checkLength(meter, {
    start: later.start,
    shortest: TONE_MS - 100,
    longest: TONE_MS + 2000,
  });
  console.log(`ok: with Berlakukan, the next bell plays the new usual sound (${second})`);

  NodeFS.rmSync(NodePath.join(userDataDir, "sounds", FILE));
  const lost = `“${NAME}” hilang`;
  await says(screen, lost);
  await savePictures(app, screen, "sound-missing");
  await bringIn();
  await saysNoMore(screen, lost);
  console.log("ok: the screen says which sound is gone, until somebody adds it again");

  await screen.click("button", USUAL);
  if (!(await screen.lacks("button", `Hapus suara ${NAME}`))) {
    throw new Error("The screen offers to remove a sound in use.");
  }
  await screen.click("button", "Bel bawaan");
  await screen.click("button", "Ubah");
  await screen.click("button", "Hapus semua");
  await screen.click("button", "Berlakukan");
  await screen.find("heading", "Belum ada bel");
  await screen.click("button", "Tambah bel");
  await screen.click("button", USUAL);
  await screen.click("button", `Hapus suara ${NAME}`);
  await shownSnapshot(app, "the sound is gone", ({ sounds }) =>
    sounds.added.every(({ sound }) => sound !== FILE),
  );
  console.log("ok: the screen removes a sound only when nothing uses it");

  await checkUndated(app, screen);
};
