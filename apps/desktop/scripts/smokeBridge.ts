import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import * as NodeTimersPromises from "node:timers/promises";

import { minuteOf } from "../src/bells/localTime.ts";
import { CalendarReply, Reply, Update } from "../src/screen/bridge.ts";
import { CalendarCommand, Command } from "../src/screen/contract.ts";
import { openScreen } from "./screenPage.ts";
import { type App, askPage, visiblePage, waitFor } from "./smokeApp.ts";

// Genta looks once a second, so several looks fit in it.
const SEVERAL_LOOKS_MS = 4000;

const encodeCommand = Schema.encodeSync(Schema.fromJsonString(Command));
const encodeCalendarCommand = Schema.encodeSync(Schema.fromJsonString(CalendarCommand));
const decodeCalendarReply = Schema.decodeSync(Schema.fromJsonString(CalendarReply));
const decodeReply = Schema.decodeSync(Schema.fromJsonString(Reply));
const decodeUpdate = Schema.decodeSync(Schema.fromJsonString(Schema.NullOr(Update)));

/** Sends a command from the page, and fails when Genta could not do it. */
export const commandFromPage = async (app: App, command: Command) => {
  const reply = decodeReply(
    await askPage(app, `window.genta.run(${encodeCommand(command)}).then(JSON.stringify)`),
  );
  if (reply._tag === "Failed") throw new Error(`${command._tag} failed: ${reply.reason}.`);
};

export const askAboutCalendar = async (app: App, command: CalendarCommand) =>
  decodeCalendarReply(
    await askPage(app, `window.genta.run(${encodeCalendarCommand(command)}).then(JSON.stringify)`),
  );

/** Sends a command about dates from the page, and fails when Genta did not do it. */
export const calendarCommand = async (app: App, command: CalendarCommand) => {
  const reply = await askAboutCalendar(app, command);
  if (reply._tag !== "Done") throw new Error(`${command._tag} ended as ${JSON.stringify(reply)}.`);
};

/** Makes the page listen. The page remembers only the last update. */
export const subscribePage = (app: App) =>
  askPage(
    app,
    `globalThis.lastUpdate = null;
     globalThis.unsubscribe = window.genta.subscribe((update) => { globalThis.lastUpdate = update; });
     "subscribed"`,
  );

export const lastUpdate = async (app: App) =>
  decodeUpdate(await askPage(app, "JSON.stringify(globalThis.lastUpdate)"));

const snapshotOf = (app: App) =>
  waitFor("the window to get a snapshot", async () => {
    const update = await lastUpdate(app);
    return update?._tag === "Snapshot" ? update.snapshot : undefined;
  });

const minuteHere = () =>
  minuteOf(DateTime.makeZonedUnsafe(Date.now(), { timeZone: DateTime.zoneMakeLocal() }));

const staysAt = async (app: App, what: string) => {
  const before = await app.snapshotsTaken();
  await NodeTimersPromises.setTimeout(SEVERAL_LOOKS_MS);
  const after = await app.snapshotsTaken();
  if (after !== before) throw new Error(`${what}, and Genta took ${after - before} snapshots.`);
};

// Each has a shape that `Command` does not allow.
const WRONG_COMMANDS = `[
  undefined,
  "Publish",
  { _tag: "DeleteEverything" },
  { _tag: "SetVolume", volume: 400 },
  { _tag: "SetMuted", muted: "yes" },
]`;

/** Leaves the page with its own script, which subscribes. */
export const checkBridge = async (app: App) => {
  const screen = await openScreen(app);
  await screen.reloadWithoutScript();
  const seen = await askPage(
    app,
    `[Object.keys(window.genta).sort(), typeof require, typeof process].join(" ")`,
  );
  if (seen !== "run,subscribe undefined undefined") {
    throw new Error(`The page has ${seen}.`);
  }
  console.log("ok: the page has window.genta with run and subscribe, and no Node");

  await staysAt(app, "Nobody subscribed");
  const earliest = minuteHere();
  await subscribePage(app);
  const { minute, volume, muted } = await snapshotOf(app);
  if (minute < earliest || minute > minuteHere()) {
    throw new Error(`The snapshot says ${minute}, and this computer says ${minuteHere()}.`);
  }
  console.log(`ok: a subscriber gets a snapshot with the right minute (${minute})`);

  const answers = await askPage(
    app,
    `Promise.all(${WRONG_COMMANDS}.map((command) =>
       window.genta.run(command).then(() => "accepted", () => "refused"),
     )).then((answers) => [...new Set(answers)].join(" "))`,
  );
  if (answers !== "refused") throw new Error(`A command with a wrong shape was ${answers}.`);
  const later = await snapshotOf(app);
  if (later.volume !== volume || later.muted !== muted) {
    throw new Error("A refused command changed something.");
  }
  console.log("ok: a command with a wrong shape is refused, and changes nothing");

  await askPage(app, `globalThis.unsubscribe(); "unsubscribed"`);
  // The news that the page let go is still on its way.
  await NodeTimersPromises.setTimeout(500);
  await staysAt(app, "The page unsubscribed");
  await subscribePage(app);
  await snapshotOf(app);
  const before = await app.snapshotsTaken();
  await NodeTimersPromises.setTimeout(SEVERAL_LOOKS_MS);
  const taken = (await app.snapshotsTaken()) - before;
  if (taken < 2) throw new Error(`An open window made Genta take only ${taken} snapshots.`);
  console.log(`ok: Genta takes snapshots only for a subscriber (${taken} in 4 seconds)`);
  await screen.reload();
  screen.close();
  await visiblePage(app);
};

/** Needs a window that was subscribed when it closed. */
export const checkUpdatesStop = async (app: App) => {
  await staysAt(app, "The window is closed");
  console.log("ok: Genta takes no snapshot after the window closes");
};
