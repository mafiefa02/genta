// Without options this runs the built app unpackaged. `--executable <Genta.exe>` runs an installed
// one, `--pictures <folder>` saves pictures, and switches after `--` go to Chromium. On Windows it
// switches the speakers, the time zone, light and dark mode, and Genta's login entry, and it moves the
// mouse, so run it only where nobody needs them, as in CI.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { NO_BELLS } from "../src/screen/problems.ts";
import {
  closeWindow,
  endEverything,
  hasNoWindow,
  isInstalled,
  isRenderer,
  isWindows,
  kindOf,
  launchAgain,
  measure,
  powershell,
  quitFromTray,
  rendererEnds,
  startApp,
  userDataDir,
  visiblePage,
  waitFor,
} from "./smokeApp.ts";
import { checkBells, checkTimeZone } from "./smokeBells.ts";
import { checkBridge, checkUpdatesStop } from "./smokeBridge.ts";
import {
  checkDisabledEntry,
  checkEntryStaysAway,
  checkFirstEntry,
  disableEntry,
} from "./smokeLogin.ts";
import { checkOwnSounds } from "./smokeOwnSounds.ts";
import { checkFirstRun, checkScreen, checkSpeakerGone } from "./smokeScreen.ts";
import { checkSoundScreen } from "./smokeSoundScreen.ts";
import { checkSounds } from "./smokeSounds.ts";
import { hoverFailures } from "./smokeTray.ts";
import { forgetLoginEntry } from "./windowsLogin.ts";
import { startSpeakerMeter } from "./windowsSpeaker.ts";

const report = (rows: ReadonlyArray<Awaited<ReturnType<typeof measure>>>) => {
  const table = [
    `| State | Processes | ${isWindows ? "Private bytes" : "Footprint"} (MB) | By process (MB) |`,
    "| --- | ---: | ---: | --- |",
    ...rows.map((row) => {
      const parts = row.memory.map(
        (each) => `${kindOf(each.process)} ${each.megabytes.toFixed(0)}`,
      );
      return `| ${row.state} | ${row.memory.length} | ${row.megabytes.toFixed(0)} | ${parts.join(", ")} |`;
    }),
  ].join("\n");
  console.log(`\n${table}\n`);
  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (summary) NodeFS.appendFileSync(summary, `### Genta memory\n\n${table}\n`);
};

const textOfWindows = (pid: number) =>
  powershell(`
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$own = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ProcessIdProperty, ${pid})
[System.Windows.Automation.AutomationElement]::RootElement.FindAll('Children', $own) |
  ForEach-Object { $_.FindAll('Subtree', [System.Windows.Automation.Condition]::TrueCondition) } |
  ForEach-Object { $_.Current.Name }`);

const checkBrokenDatabase = async () => {
  const database = NodePath.join(userDataDir, "genta.db");
  for (const suffix of ["-wal", "-shm"]) NodeFS.rmSync(`${database}${suffix}`, { force: true });
  NodeFS.writeFileSync(database, "This is not a database. ".repeat(500));

  const app = await startApp([]);
  await waitFor("the message that no bell will ring", async () =>
    textOfWindows(app.pid).includes(NO_BELLS.title) ? true : undefined,
  );
  await hasNoWindow(app);
  const { tooltip, items } = await app.tray();
  if (!tooltip.includes("tidak ada bel yang akan berbunyi") || items[0]?.label !== NO_BELLS.title) {
    throw new Error(`Without a database, the tray says "${tooltip}".`);
  }
  await quitFromTray(app);
  console.log("ok: Genta says that it cannot open a damaged database, and its tray still quits it");
};

if (isInstalled) forgetLoginEntry();
const meter = isWindows ? await startSpeakerMeter() : undefined;
try {
  const first = await startApp([]);
  const page = await visiblePage(first);
  console.log("ok: the window opens and shows its page");
  const open = await measure("Window open", first.pid);
  await checkFirstRun(first);
  if (isInstalled) await checkFirstEntry(first);

  await closeWindow(first, page.id);
  await rendererEnds(first.pid, "the renderer to end");
  const tray = await measure("In the tray", first.pid);
  if (tray.memory.some((each) => isRenderer(each.process))) {
    throw new Error("A renderer came back in the tray.");
  }
  console.log("ok: closing the window ends its renderer and leaves the app running");

  const sounds = await checkSounds(first, meter);

  const connected = await launchAgain(first);
  console.log("ok: a second launch exits and brings the window back");

  await checkBridge(first);
  const showing = await measure("Window open, with updates", first.pid);
  await closeWindow(first, connected.id);
  await rendererEnds(first.pid, "the renderer to end");
  await checkUpdatesStop(first);
  const shown = await measure("In the tray, after updates", first.pid);
  // The screen is a new one, so this also checks a second connection.
  await launchAgain(first);
  await checkScreen(first, meter);
  await checkOwnSounds(first, meter);
  await checkSoundScreen(first, meter);

  const { app: last, checkRecord } = await checkBells({
    app: first,
    meter,
    startArgs: ["--start-in-tray"],
    onRestart: async (app) => {
      await visiblePage(app);
      if (isInstalled) await checkEntryStaysAway(app);
    },
    onSpeakerGone: checkSpeakerGone,
  });
  const disabled = isInstalled ? await disableEntry(last) : undefined;
  await quitFromTray(last);

  const atLogin = await startApp(["--start-in-tray"]);
  await checkRecord(atLogin);
  if (disabled !== undefined) await checkDisabledEntry(atLogin, disabled);
  const quiet = await measure("Started at login", atLogin.pid);
  await hasNoWindow(atLogin);
  console.log("ok: a start at login opens no window");
  await checkTimeZone(atLogin);
  await quitFromTray(atLogin);

  if (isWindows) await checkBrokenDatabase();
  report([open, tray, ...sounds, showing, shown, quiet]);
  if (hoverFailures.length > 0) throw new AggregateError(hoverFailures, "The hover failed.");
} finally {
  meter?.stop();
  await endEverything();
}
