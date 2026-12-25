// Temporary. Runs the checks of the tray against a Genta that never changes its icon or its tooltip,
// and fails when they pass.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";

import { Volume } from "../src/bells/soundPlayer.ts";
import { VOLUME_ZERO } from "../src/screen/problems.ts";
import { endEverything, powershell, startApp, visiblePage } from "./smokeApp.ts";
import { commandFromPage } from "./smokeBridge.ts";
import { checkTrayIcon, expectOnHover, expectTray } from "./smokeTray.ts";

const file = NodePath.join(import.meta.dirname, "../dist-electron/main.cjs");
const built = NodeFS.readFileSync(file, "utf8");
const CHANGE =
  /if \(next\.icon !== state\.icon\) tray\.setImage\([^;]+;\s*state = next;\s*tray\.setToolTip\([^;]+;/;
if (!CHANGE.test(built)) throw new Error("The built app has no such line.");
NodeFS.writeFileSync(file, built.replace(CHANGE, "state = next;"));

const mustFail = async (what: string, check: () => Promise<void>) => {
  const error: unknown = await check().then(
    () => undefined,
    (cause: unknown) => cause,
  );
  if (error === undefined) throw new Error(`${what} passes with a broken Genta.`);
  console.log(`ok: ${what} fails with a broken Genta:`, error);
};

try {
  const app = await startApp([]);
  await visiblePage(app);
  await NodeTimersPromises.setTimeout(3000);
  powershell(`
Get-ChildItem 'HKCU:\\Control Panel\\NotifyIconSettings' | Where-Object { $_.GetValue('ExecutablePath') -like '*\\electron.exe' } |
  ForEach-Object { Set-ItemProperty -Path $_.PSPath -Name IsPromoted -Type DWord -Value 1 }`);
  await NodeTimersPromises.setTimeout(2000);
  await checkTrayIcon(app, "working");
  await expectOnHover(app, "Genta", "broken-tooltip-working");

  await commandFromPage(app, { _tag: "SetVolume", volume: Volume.make(0) });
  await expectTray(app, `Genta\n${VOLUME_ZERO}`, "Buka Genta");
  await mustFail("The check of the icon", () => checkTrayIcon(app, "silent"));
  await mustFail("The check of the tooltip", () =>
    expectOnHover(app, `Genta\n${VOLUME_ZERO}`, "broken-tooltip-silent"),
  );
} finally {
  await endEverything();
  NodeFS.writeFileSync(file, built);
}
