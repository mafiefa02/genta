// oxlint-disable eslint/no-await-in-loop -- each loop polls a running app, one question at a time
// Drives a real Genta the way a user does and reports its memory. Without options it runs the
// built app unpackaged. `--executable <Genta.exe>` runs an installed one. Switches after `--` go to
// Chromium, to compare their memory: `node scripts/smoke.ts -- --in-process-gpu`.
import * as Schema from "effect/Schema";
import * as NodeChildProcess from "node:child_process";
import * as NodeEvents from "node:events";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";
import * as NodeUtil from "node:util";

import { electronExecutable } from "./electronExecutable.ts";

/**
 * Megabytes for the whole process tree. Enforced on Windows only, the one platform Genta ships
 * for. The number is private bytes there and physical footprint on macOS.
 */
const BUDGET_MB = { window: 400, tray: 250 };

const PAGE_TEXT = "Genta";
const STEP_MS = 30_000;
const isWindows = process.platform === "win32";

const { values, positionals: switches } = NodeUtil.parseArgs({
  allowPositionals: true,
  options: { executable: { type: "string" } },
});
const executable = values.executable ?? electronExecutable();
const appArgs = values.executable === undefined ? [NodePath.join(import.meta.dirname, "..")] : [];

const userDataDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "genta-smoke-"));
// T3 Code and VS Code set this in their terminals, and it turns Electron into plain Node.
const { ELECTRON_RUN_AS_NODE: _runAsNode, ...inheritedEnv } = process.env;
const env = { ...inheritedEnv, GENTA_USER_DATA_DIR: userDataDir };

/** Asks until there is an answer. The deadline keeps a broken app from hanging CI. */
const waitFor = async <A>(what: string, ask: () => Promise<A | undefined>): Promise<A> => {
  const deadline = Date.now() + STEP_MS;
  let lastError: unknown;
  while (Date.now() < deadline) {
    try {
      const answer = await ask();
      if (answer !== undefined) return answer;
    } catch (error) {
      lastError = error;
    }
    await NodeTimersPromises.setTimeout(250);
  }
  throw new Error(`Timed out waiting for ${what}.`, { cause: lastError });
};

// Processes

type Process = {
  readonly pid: number;
  readonly parentPid: number;
  readonly command: string;
};

// PowerShell 7, which runs CI's steps, leaves its own module path here, and Windows PowerShell
// cannot load those modules.
const { PSModulePath: _psModulePath, ...powershellEnv } = process.env;
const powershell = (script: string) =>
  NodeChildProcess.execFileSync("powershell.exe", ["-NoProfile", "-Command", script], {
    env: powershellEnv,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    timeout: STEP_MS,
  });

const decodeWindowsProcesses = Schema.decodeSync(
  Schema.fromJsonString(
    Schema.Array(
      Schema.Struct({
        pid: Schema.Finite,
        parentPid: Schema.Finite,
        startedAt: Schema.Finite,
        command: Schema.String,
      }),
    ),
  ),
);

const WINDOWS_PROCESSES = `
$ErrorActionPreference = 'Stop'
Get-CimInstance Win32_Process | Where-Object { $_.CreationDate } | ForEach-Object {
  [pscustomobject]@{
    pid = $_.ProcessId
    parentPid = $_.ParentProcessId
    startedAt = ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds()
    command = [string]$_.CommandLine
  }
} | ConvertTo-Json -Compress
`;

const windowsProcesses = (): ReadonlyArray<Process> => {
  const all = decodeWindowsProcesses(powershell(WINDOWS_PROCESSES));
  const startedAt = new Map(all.map((each) => [each.pid, each.startedAt]));
  // Windows reuses PIDs and never updates a parent PID, so a parent younger than its child is
  // some unrelated process.
  return all.filter((each) => (startedAt.get(each.parentPid) ?? 0) <= each.startedAt);
};

const unixProcesses = (): ReadonlyArray<Process> =>
  NodeChildProcess.execFileSync("ps", ["-axo", "pid=,ppid=,args="], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    timeout: STEP_MS,
  })
    .split("\n")
    .flatMap((line) => {
      const [, pid, parentPid, command] = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line) ?? [];
      return command === undefined
        ? []
        : [{ pid: Number(pid), parentPid: Number(parentPid), command }];
    });

const allProcesses = isWindows ? windowsProcesses : unixProcesses;

/** Every process this script has caused, so cleanup touches these and nothing else. */
const started = new Map<number, Process>();

const processTree = (root: number): ReadonlyArray<Process> => {
  const all = allProcesses();
  const tree = all.filter((each) => each.pid === root);
  // The list grows while it is walked, which reaches every generation.
  for (const parent of tree) tree.push(...all.filter((each) => each.parentPid === parent.pid));
  for (const each of tree) started.set(each.pid, each);
  return tree;
};

const survivors = () =>
  allProcesses().filter((each) => started.get(each.pid)?.command === each.command);

const kindOf = ({ command }: Process) => {
  const [, type] = /--type=([\w-]+)/.exec(command) ?? [];
  const [, service] = /--utility-sub-type=([\w.]+)/.exec(command) ?? [];
  return service?.split(".")[0] ?? type ?? "main";
};
const isRenderer = (each: Process) => kindOf(each) === "renderer";

type Memory = { readonly process: Process; readonly megabytes: number };

const windowsMemory = (tree: ReadonlyArray<Process>): ReadonlyArray<Memory> => {
  const lines = powershell(
    'Get-Process | ForEach-Object { "$($_.Id) $($_.PrivateMemorySize64)" }',
  ).split(/\r?\n/);
  const bytes = new Map(
    lines.map((line) => {
      const [pid, size] = line.split(" ");
      return [pid, size];
    }),
  );
  // A helper can end between the two questions.
  return tree.flatMap((each) => {
    const size = bytes.get(String(each.pid));
    return size === undefined ? [] : [{ process: each, megabytes: Number(size) / 1024 ** 2 }];
  });
};

// Not RSS: macOS compresses idle memory, and RSS then drops to a fifth at random. This is the
// number that Activity Monitor shows.
const macMemory = (tree: ReadonlyArray<Process>): ReadonlyArray<Memory> =>
  tree.map((each) => {
    const output = NodeChildProcess.execFileSync(
      "footprint",
      ["-f", "bytes", "-p", String(each.pid)],
      { encoding: "utf8", timeout: STEP_MS },
    );
    const [, bytes] = /Footprint: (\d+) B/.exec(output) ?? [];
    if (bytes === undefined) throw new Error(`footprint gave no number for ${each.pid}.`);
    return { process: each, megabytes: Number(bytes) / 1024 ** 2 };
  });

const memoryOf = isWindows ? windowsMemory : macMemory;
const total = (memory: ReadonlyArray<Memory>) =>
  memory.reduce((sum, each) => sum + each.megabytes, 0);

/** Memory once two readings two seconds apart agree within 2%, or after ten readings. */
const settledMemory = async (root: number) => {
  let memory = memoryOf(processTree(root));
  for (let reading = 1; reading < 10; reading += 1) {
    await NodeTimersPromises.setTimeout(2000);
    const previous = total(memory);
    memory = memoryOf(processTree(root));
    if (Math.abs(total(memory) - previous) < previous * 0.02) break;
  }
  return memory;
};

// DevTools

const decodeTargets = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({ id: Schema.String, type: Schema.String, webSocketDebuggerUrl: Schema.String }),
  ),
);
const decodeEvaluated = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({ result: Schema.Struct({ result: Schema.Struct({ value: Schema.String }) }) }),
  ),
);

const launch = (args: ReadonlyArray<string>) =>
  NodeChildProcess.spawn(executable, [...appArgs, ...switches, ...args], {
    env,
    stdio: ["ignore", "inherit", "pipe"],
  });

const devToolsAddress = (child: ReturnType<typeof launch>) => {
  let output = "";
  child.stderr.on("data", (chunk: Buffer) => {
    process.stderr.write(chunk);
    output += chunk.toString();
  });
  return waitFor("DevTools to listen", async () => {
    const [, address] = /DevTools listening on ws:\/\/([^/\s]+)/.exec(output) ?? [];
    return address;
  });
};

const openPage = async (address: string) => {
  const response = await fetch(`http://${address}/json/list`, {
    signal: AbortSignal.timeout(5000),
  });
  const targets = decodeTargets(await response.json());
  return targets.find((target) => target.type === "page");
};

const evaluate = async (url: string, expression: string) => {
  const socket = new WebSocket(url);
  const signal = AbortSignal.timeout(5000);
  try {
    await NodeEvents.EventEmitter.once(socket, "open", { signal });
    const answer = NodeEvents.EventEmitter.once(socket, "message", { signal });
    socket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression } }));
    const [event] = await answer;
    return decodeEvaluated(event.data).result.result.value;
  } finally {
    socket.close();
  }
};

const visiblePage = (address: string) =>
  waitFor(`a visible window that says "${PAGE_TEXT}"`, async () => {
    const page = await openPage(address);
    if (page === undefined) return undefined;
    const text = await evaluate(
      page.webSocketDebuggerUrl,
      "document.visibilityState + ' ' + document.body.innerText",
    );
    return text.startsWith("visible") && text.includes(PAGE_TEXT) ? page : undefined;
  });

/** On Windows this is the message that the X button sends. Elsewhere DevTools closes the page. */
const closeWindow = async (pid: number, address: string, pageId: string) => {
  if (isWindows) {
    const answer = powershell(`(Get-Process -Id ${pid}).CloseMainWindow()`).trim();
    if (answer !== "True") throw new Error("Windows found no main window to close.");
    return;
  }
  await fetch(`http://${address}/json/close/${pageId}`, { signal: AbortSignal.timeout(5000) });
};

const exitOf = async (child: NodeChildProcess.ChildProcess, what: string) => {
  if (child.exitCode === null && child.signalCode === null) {
    await NodeEvents.EventEmitter.once(child, "exit", {
      signal: AbortSignal.timeout(STEP_MS),
    }).catch((cause: unknown) => {
      throw new Error(`${what} did not exit.`, { cause });
    });
  }
  if (child.exitCode !== 0) {
    throw new Error(`${what} exited with ${child.exitCode ?? child.signalCode}.`);
  }
};

// Report

const measure = async (state: string, root: number, budget: number) => {
  const memory = await settledMemory(root);
  if (!memory.some((each) => each.process.pid === root)) {
    throw new Error(`${state}: the app is not running.`);
  }
  return { state, memory, megabytes: total(memory), budget };
};

const report = (rows: ReadonlyArray<Awaited<ReturnType<typeof measure>>>) => {
  const table = [
    `| State | Processes | ${isWindows ? "Private bytes" : "Footprint"} (MB) | Budget (MB) | By process (MB) |`,
    "| --- | ---: | ---: | ---: | --- |",
    ...rows.map((row) => {
      const parts = row.memory.map(
        (each) => `${kindOf(each.process)} ${each.megabytes.toFixed(0)}`,
      );
      const budget = isWindows ? row.budget : `${row.budget} (Windows only)`;
      return `| ${row.state} | ${row.memory.length} | ${row.megabytes.toFixed(0)} | ${budget} | ${parts.join(", ")} |`;
    }),
  ].join("\n");
  console.log(`\n${table}\n`);
  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (summary) NodeFS.appendFileSync(summary, `### Genta memory\n\n${table}\n`);

  const over = rows.filter((row) => isWindows && row.megabytes > row.budget);
  if (over.length > 0) {
    throw new Error(`Over the memory budget: ${over.map((row) => row.state).join(", ")}.`);
  }
};

const child = launch(["--remote-debugging-port=0"]);
let second: ReturnType<typeof launch> | undefined;
try {
  await NodeEvents.EventEmitter.once(child, "spawn");
  const pid = child.pid;
  if (pid === undefined) throw new Error("The app has no process.");

  const address = await devToolsAddress(child);
  const page = await visiblePage(address);
  console.log("ok: the window opens and shows its page");
  const open = await measure("Window open", pid, BUDGET_MB.window);

  await closeWindow(pid, address, page.id);
  await waitFor("the renderer to end", async () => {
    const tree = processTree(pid);
    if (tree.length === 0) throw new Error("Closing the window ended the app.");
    return tree.some(isRenderer) ? undefined : true;
  });
  const tray = await measure("In the tray", pid, BUDGET_MB.tray);
  if (tray.memory.some((each) => isRenderer(each.process))) {
    throw new Error("A renderer came back in the tray.");
  }
  console.log("ok: closing the window ends its renderer and leaves the app running");

  second = launch([]);
  second.stderr.pipe(process.stderr);
  await exitOf(second, "The second launch");
  await visiblePage(address);
  console.log("ok: a second launch exits and brings the window back");

  report([open, tray]);

  // Windows has no signal that asks a process to quit, so there cleanup ends it.
  if (!isWindows) {
    processTree(pid);
    child.kill("SIGTERM");
    await exitOf(child, "The app");
    console.log("ok: the app quits when asked");
  }
} finally {
  if (child.pid !== undefined && child.exitCode === null) processTree(child.pid);
  second?.kill();
  child.kill();
  // Chromium's helpers end with the main process, but not in the same instant.
  await waitFor("the app's processes to end", async () =>
    survivors().length === 0 ? true : undefined,
  ).catch(() => {
    for (const { pid } of survivors()) process.kill(pid, "SIGKILL");
  });
  NodeFS.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
