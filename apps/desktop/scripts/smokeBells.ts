import * as DateTime from "effect/DateTime";
import * as NodeTimersPromises from "node:timers/promises";

import { addMinutes, dateOf, type LocalMinute, minuteOf, timeOf } from "../src/bells/localTime.ts";
import {
  type App,
  hasNoWindow,
  isWindows,
  powershell,
  quitFromTray,
  sleepUntil,
  startApp,
  waitFor,
} from "./smokeApp.ts";
import { lastUpdate, subscribePage } from "./smokeBridge.ts";
import { SPEAKER_LAG_MS, withoutSpeakers } from "./smokeSounds.ts";
import { expectCalmTray } from "./smokeTray.ts";
import { checkCalmAgain, checkWarnings } from "./smokeWarnings.ts";
import type { SpeakerMeter } from "./windowsSpeaker.ts";

export const MINUTE_MS = 60_000;
// The engine looks at the clock every five seconds.
const NEXT_LOOK_MS = 7000;

type Expected = {
  readonly minute: LocalMinute;
  readonly status: string;
  readonly problem: string | null;
};

const ringsOf = async (app: App, minute: LocalMinute) => {
  const { health, rings } = await app.report(dateOf(minute));
  if (health._tag === "Failing") throw new Error(`The engine is failing: ${health.why}`);
  return rings.filter((ring) => ring.minute === minute);
};

export const expectRing = async (app: App, { minute, status, problem }: Expected) => {
  const rings = await ringsOf(app, minute);
  const [ring] = rings;
  if (rings.length !== 1 || ring?.status !== status || ring.problem !== problem) {
    throw new Error(`Expected one ${status} (${problem}), and got ${JSON.stringify(rings)}.`);
  }
};

export const ringBecomes = async (app: App, minute: LocalMinute, status: string) => {
  let seen = "no ring";
  try {
    await waitFor(`the ${minute} bell to be ${status}`, async () => {
      const [ring] = await ringsOf(app, minute);
      if (ring !== undefined) seen = `${ring.status} (${ring.problem})`;
      return ring?.status === status ? true : undefined;
    });
  } catch (cause) {
    throw new Error(`The ${minute} bell did not become ${status}. Last seen: ${seen}.`, { cause });
  }
};

// Room to type five bells, and for the player that opens in the minute before the first one.
const TIME_TO_TYPE_MS = 40_000;

/** Waits until this much of the minute is left, and gives the start of the next one. */
export const waitForRoom = async (needed: number) => {
  const left = MINUTE_MS - (Date.now() % MINUTE_MS);
  if (left < needed) await NodeTimersPromises.setTimeout(left + 100);
  return Math.ceil(Date.now() / MINUTE_MS) * MINUTE_MS;
};

/** The bells belong to today alone. */
const publishBells = async ({ app, meter, typeBells }: Options) => {
  const firstStart = await waitForRoom(TIME_TO_TYPE_MS);
  const now = await app.clock();
  const bells = [
    { minute: addMinutes(now, 1), start: firstStart },
    { minute: addMinutes(now, 2), start: firstStart + MINUTE_MS },
    { minute: addMinutes(now, 3), start: firstStart + 2 * MINUTE_MS },
    // The free minute before each of these leaves time for a warning, and for the window.
    { minute: addMinutes(now, 5), start: firstStart + 4 * MINUTE_MS },
    { minute: addMinutes(now, 8), start: firstStart + 7 * MINUTE_MS },
  ] as const;
  // Without a meter, nobody takes the speaker away, and the last two would ring into later checks.
  const today = (meter === undefined ? bells.slice(0, 3) : bells).map(({ minute }) => ({
    minute,
    name: `Bel ${minute}`,
  }));
  await typeBells(app, today);
  if (Date.now() >= firstStart) throw new Error("The bells of today were ready too late.");
  return bells;
};

export type TypedBell = { readonly minute: LocalMinute; readonly name: string };

type Options = {
  readonly app: App;
  readonly meter: SpeakerMeter | undefined;
  readonly startArgs: ReadonlyArray<string>;
  /** Makes these bells live for today alone, on the screen of the app. */
  readonly typeBells: (app: App, bells: ReadonlyArray<TypedBell>) => Promise<void>;
  readonly onRestart: (app: App) => Promise<void>;
  /** Runs with an open window and no speaker. Its result runs when the speaker is back. */
  readonly onSpeakerGone: (app: App) => Promise<() => Promise<void>>;
};

/**
 * Needs an open window and today as `checkCalendar` leaves it. Ends with another run of Genta than it began with,
 * because it restarts Genta during bells.
 */
export const checkBells = async (options: Options) => {
  const { meter } = options;
  let { app } = options;
  // Windows still plays the end of the sound before this check.
  await NodeTimersPromises.setTimeout(SPEAKER_LAG_MS);
  const published = Date.now();
  const [rang, cut, missed, risky, back] = await publishBells(options);
  await subscribePage(app);

  const restart = async (minute: LocalMinute, args: ReadonlyArray<string>) => {
    await quitFromTray(app);
    await NodeTimersPromises.setTimeout(SPEAKER_LAG_MS);
    const silentSince = Date.now();
    app = await startApp(args);
    if ((await app.clock()) !== minute) throw new Error("The restart missed the bell's minute.");
    return silentSince;
  };
  const staysSilent = (since: number, what: string) => {
    if (meter?.firstSoundAfter(since) !== undefined) throw new Error(`${what} made a sound.`);
  };

  await sleepUntil(rang.start);
  await ringBecomes(app, rang.minute, "rang");
  const heard = meter?.firstSoundAfter(published);
  if (meter !== undefined && heard === undefined) throw new Error("The speaker stayed silent.");
  if (heard !== undefined && heard < rang.start) {
    throw new Error(
      `The speaker had a sound ${heard - published} ms after the publish, and ${rang.start - heard} ms before the bell's minute.`,
    );
  }
  const delay = heard === undefined ? "" : ` (first sound ${heard - rang.start} ms into it)`;
  await expectRing(app, { minute: rang.minute, status: "rang", problem: null });
  console.log(`ok: a bell that somebody typed for today alone rings in its minute${delay}`);
  const names = (await ringsOf(app, rang.minute)).map(({ name }) => name);
  if (names.join() !== `Bel ${rang.minute}`) {
    throw new Error(`A date with bells of its own rang ${names.join(" and ")}.`);
  }
  console.log("ok: a date with bells of its own rings them, and not the usual bell of that minute");
  await waitFor("the window to hear that the bell rang", async () => {
    const update = await lastUpdate(app);
    if (update?._tag !== "Snapshot") return undefined;
    const shown = update.snapshot.today.find(({ time }) => time === timeOf(rang.minute));
    return shown?.status === "rang" ? true : undefined;
  });
  console.log("ok: the window hears that the bell rang");

  const afterRang = await restart(rang.minute, []);
  await options.onRestart(app);
  await sleepUntil(cut.start - 100);
  staysSilent(afterRang, "A restart in the minute of a bell that rang");
  await expectRing(app, { minute: rang.minute, status: "rang", problem: null });
  console.log("ok: a restart in the same minute does not ring the bell again");

  await sleepUntil(cut.start);
  await ringBecomes(app, cut.minute, "ringing");
  await NodeTimersPromises.setTimeout(2000);
  if (meter !== undefined && meter.firstSoundAfter(cut.start) === undefined) {
    throw new Error("There was no bell to cut.");
  }
  const afterCut = await restart(cut.minute, options.startArgs);
  await hasNoWindow(app);
  await sleepUntil(missed.start - 10_000);
  staysSilent(afterCut, "A restart in the minute of a bell that was cut");
  await expectRing(app, { minute: cut.minute, status: "interrupted", problem: null });
  console.log("ok: a bell that a quit cuts off is interrupted, and does not ring again");

  if (meter !== undefined) {
    const { silentSince, checkReturn } = await withoutSpeakers(meter, async () => {
      if (Date.now() >= missed.start) throw new Error("The speaker turned off too late.");
      const since = Date.now();
      await sleepUntil(missed.start + MINUTE_MS);
      await checkWarnings(app, { missed, risky });
      return { silentSince: since, checkReturn: await options.onSpeakerGone(app) };
    });
    await NodeTimersPromises.setTimeout(NEXT_LOOK_MS);
    staysSilent(silentSince, "A bell without a speaker");
    await expectRing(app, { minute: missed.minute, status: "missed", problem: "no-speaker" });
    await expectRing(app, { minute: risky.minute, status: "missed", problem: "no-speaker" });
    console.log("ok: a bell without a speaker is missed, and does not ring late");
    await checkReturn();
    await checkCalmAgain(app, { missed, risky }, back);
    await ringBecomes(app, back.minute, "rang");
  }

  const checkRecord = async (later: App) => {
    await expectRing(later, { minute: rang.minute, status: "rang", problem: null });
    await expectRing(later, { minute: cut.minute, status: "interrupted", problem: null });
    if (meter !== undefined) {
      await expectRing(later, { minute: missed.minute, status: "missed", problem: "no-speaker" });
      await expectRing(later, { minute: risky.minute, status: "missed", problem: "no-speaker" });
    }
    console.log("ok: the record is still there after a quit and a start");
    const repeated = await later.notifications();
    if (repeated.length > 0) throw new Error(`Genta warns again: ${JSON.stringify(repeated)}.`);
    await expectCalmTray(later);
    console.log("ok: a start repeats no old warning");
  };
  return { app, checkRecord };
};

const ZONES = [
  { windows: "SE Asia Standard Time", iana: "Asia/Jakarta" },
  { windows: "Tokyo Standard Time", iana: "Asia/Tokyo" },
];

/** Needs a Genta that has only been in the tray, because its window would also bring the news. */
export const checkTimeZone = async (app: App) => {
  if (!isWindows) return;
  const original = powershell("tzutil /g").trim();
  try {
    for (const { windows, iana } of ZONES) {
      powershell(`tzutil /s '${windows}'`);
      const changed = Date.now();
      // oxlint-disable-next-line eslint/no-await-in-loop -- the computer has one time zone at a time
      await waitFor(`Genta to follow ${windows}`, async () => {
        const wanted = minuteOf(DateTime.makeZonedUnsafe(Date.now(), { timeZone: iana }));
        return (await app.clock()) === wanted ? true : undefined;
      });
      console.log(`ok: Genta follows the zone ${windows} (after ${Date.now() - changed} ms)`);
    }
  } finally {
    powershell(`tzutil /s '${original}'`);
  }
};
