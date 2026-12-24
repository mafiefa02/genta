import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";
import { createServer } from "vite-plus";

import { electronExecutable } from "./electronExecutable.ts";

const uiDir = NodePath.join(import.meta.dirname, "../../ui");
const ui = await createServer({
  root: uiDir,
  configFile: NodePath.join(uiDir, "vite.config.ts"),
});
await ui.listen();
ui.printUrls();
const url = ui.resolvedUrls?.local[0];
if (url === undefined) throw new Error("The UI server has no local address.");

// T3 Code and VS Code set this in their terminals, and it turns Electron into plain Node.
const { ELECTRON_RUN_AS_NODE: _runAsNode, ...env } = process.env;
const electron = NodeChildProcess.spawn(electronExecutable(), [".", ...process.argv.slice(2)], {
  cwd: NodePath.join(import.meta.dirname, ".."),
  stdio: "inherit",
  env: { ...env, GENTA_UI_DEV_URL: url },
});
electron.on("exit", (code) => process.exit(code ?? 1));
process.on("exit", () => electron.kill());
process.on("SIGINT", () => electron.kill("SIGINT"));
process.on("SIGTERM", () => electron.kill("SIGTERM"));
