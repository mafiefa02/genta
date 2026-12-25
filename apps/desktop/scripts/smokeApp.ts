// oxlint-disable eslint/no-await-in-loop -- each loop polls a running app, one question at a time
import * as Schema from "effect/Schema";
import * as NodeChildProcess from "node:child_process";
import * as NodeEvents from "node:events";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";
import * as NodeUtil from "node:util";

import type { LocalDate } from "../src/bells/localTime.ts";
import { type SmokeCommand, SmokeReply } from "../src/smokeHook.ts";
import { electronExecutable } from "./electronExecutable.ts";

const STEP_MS = 30_000;
export const isWindows = process.platform === "win32";

const { values, positionals: switches } = NodeUtil.parseArgs({
  allowPositionals: true,
  options: { executable: { type: "string" }, pictures: { type: "string" } },
});
export const executable = values.executable ?? electronExecutable();
/** The installed app is the only one that starts at login. */
export const isInstalled = isWindows && values.executable !== undefined;
/** Gives `save` a file for the picture, unless nobody wants pictures. */
export const savePicture = (name: string, save: (file: string) => unknown) => {
  if (values.pictures === undefined) return;
  NodeFS.mkdirSync(values.pictures, { recursive: true });
  save(NodePath.resolve(values.pictures, `${name}.png`));
};
const appArgs = values.executable === undefined ? [NodePath.join(import.meta.dirname, "..")] : [];

export const userDataDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "genta-smoke-"));
// T3 Code and VS Code set this in their terminals, and it turns Electron into plain Node.
const { ELECTRON_RUN_AS_NODE: _runAsNode, ...inheritedEnv } = process.env;
const env = { ...inheritedEnv, GENTA_USER_DATA_DIR: userDataDir };

export const waitFor = async <A>(what: string, ask: () => Promise<A | undefined>): Promise<A> => {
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

type Process = {
  readonly pid: number;
  readonly parentPid: number;
  readonly command: string;
};

// PowerShell 7, which runs CI's steps, leaves its own module path here, and Windows PowerShell
// cannot load those modules.
const { PSModulePath: _psModulePath, ...powershellEnv } = process.env;
export const powershell = (script: string) =>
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

// Cleanup may kill only these: the user's own Electron apps run beside this script.
const ownProcesses = new Map<number, Process>();

const processTree = (root: number): ReadonlyArray<Process> => {
  const all = allProcesses();
  const tree = all.filter((each) => each.pid === root);
  for (const parent of tree) tree.push(...all.filter((each) => each.parentPid === parent.pid));
  for (const each of tree) ownProcesses.set(each.pid, each);
  return tree;
};

const survivors = () =>
  allProcesses().filter((each) => ownProcesses.get(each.pid)?.command === each.command);

export const kindOf = ({ command }: Process) => {
  const [, type] = /--type=([\w-]+)/.exec(command) ?? [];
  const [, service] = /--utility-sub-type=([\w.]+)/.exec(command) ?? [];
  return service?.split(".")[0] ?? type ?? "main";
};
export const isRenderer = (each: Process) => kindOf(each) === "renderer";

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
  return tree.flatMap((each) => {
    const size = bytes.get(String(each.pid));
    return size === undefined ? [] : [{ process: each, megabytes: Number(size) / 1024 ** 2 }];
  });
};

// Not RSS: macOS compresses idle memory, and RSS then drops to a fifth at random. This is the
// number that Activity Monitor shows.
const macMemory = (tree: ReadonlyArray<Process>): ReadonlyArray<Memory> =>
  tree.flatMap((each) => {
    const { stdout } = NodeChildProcess.spawnSync(
      "footprint",
      ["-f", "bytes", "-p", String(each.pid)],
      { encoding: "utf8", timeout: STEP_MS },
    );
    const [, bytes] = /Footprint: (\d+) B/.exec(stdout) ?? [];
    if (bytes !== undefined) return [{ process: each, megabytes: Number(bytes) / 1024 ** 2 }];
    // A helper process can end after the list of processes was read.
    if (!allProcesses().some(({ pid }) => pid === each.pid)) return [];
    throw new Error(`footprint gave no number for ${each.pid}.`);
  });

const memoryOf = isWindows ? windowsMemory : macMemory;
const total = (memory: ReadonlyArray<Memory>) =>
  memory.reduce((sum, each) => sum + each.megabytes, 0);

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

const decodeTargets = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({
      id: Schema.String,
      type: Schema.String,
      url: Schema.String,
      webSocketDebuggerUrl: Schema.String,
    }),
  ),
);
const decodeEvaluated = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({ result: Schema.Struct({ result: Schema.Struct({ value: Schema.String }) }) }),
  ),
);

const children: Array<NodeChildProcess.ChildProcess> = [];

// Nobody should hear a bell while someone develops Genta.
const mute = isWindows ? [] : ["--mute-audio"];

export const launch = (args: ReadonlyArray<string>) => {
  const child = NodeChildProcess.spawn(executable, [...appArgs, ...switches, ...mute, ...args], {
    env,
    // The message channel makes the app answer the commands of `src/smokeHook.ts`.
    stdio: ["ignore", "inherit", "pipe", "ipc"],
  });
  const { stderr } = child;
  if (stderr === null) throw new Error("The app has no error output.");
  children.push(child);
  return Object.assign(child, { stderr });
};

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

export const openPage = async (address: string) => {
  const response = await fetch(`http://${address}/json/list`, {
    signal: AbortSignal.timeout(5000),
  });
  const targets = decodeTargets(await response.json());
  // The hidden windows are pages too.
  return targets.find(
    (target) => target.type === "page" && /\/ui\/(dist\/)?index\.html/.test(target.url),
  );
};

/** Runs a script in the page. The script gives a string, or a promise of one. */
const evaluate = async (url: string, expression: string) => {
  const socket = new WebSocket(url);
  const signal = AbortSignal.timeout(5000);
  try {
    await NodeEvents.EventEmitter.once(socket, "open", { signal });
    const answer = NodeEvents.EventEmitter.once(socket, "message", { signal });
    const params = { expression, awaitPromise: true };
    socket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params }));
    const [event] = await answer;
    return decodeEvaluated(event.data).result.result.value;
  } finally {
    socket.close();
  }
};

export const visiblePage = ({ address }: App) =>
  waitFor("a visible window with a screen in it", async () => {
    const page = await openPage(address);
    if (page === undefined) return undefined;
    const text = await evaluate(
      page.webSocketDebuggerUrl,
      "document.visibilityState + ' ' + document.body.innerText",
    );
    return /^visible \S/.test(text) ? page : undefined;
  });

/** Starts Genta a second time, which opens the window of the first. */
export const launchAgain = async (running: App) => {
  const second = launch([]);
  second.stderr.pipe(process.stderr);
  await exitOf(second, "The second launch");
  return visiblePage(running);
};

/** Runs a script in the page of the open window, as the page itself could. */
export const askPage = async ({ address }: App, expression: string) => {
  const page = await openPage(address);
  if (page === undefined) throw new Error("Genta has no open window.");
  return evaluate(page.webSocketDebuggerUrl, expression);
};

export const closeWindow = async ({ pid, address }: App, pageId: string) => {
  if (isWindows) {
    const answer = powershell(`(Get-Process -Id ${pid}).CloseMainWindow()`).trim();
    if (answer !== "True") throw new Error("Windows found no main window to close.");
    return;
  }
  await fetch(`http://${address}/json/close/${pageId}`, { signal: AbortSignal.timeout(5000) });
};

export const exitOf = async (child: NodeChildProcess.ChildProcess, what: string) => {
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

export const measure = async (state: string, root: number) => {
  const memory = await settledMemory(root);
  if (!memory.some((each) => each.process.pid === root)) {
    throw new Error(`${state}: the app is not running.`);
  }
  return { state, memory, megabytes: total(memory) };
};

export const rendererEnds = (root: number, what: string) =>
  waitFor(what, async () => {
    const tree = processTree(root);
    if (tree.length === 0) throw new Error("The app ended.");
    return tree.some(isRenderer) ? undefined : true;
  });

const decodeReply = Schema.decodeUnknownSync(SmokeReply);

const unexpected = (reply: SmokeReply) => new Error(`The app answered ${JSON.stringify(reply)}.`);

/** Starts Genta and talks to it. */
export const startApp = async (args: ReadonlyArray<string>) => {
  const child = launch(["--remote-debugging-port=0", ...args]);
  const replies = NodeEvents.EventEmitter.on(child, "message");
  const address = await devToolsAddress(child);
  const pid = child.pid;
  if (pid === undefined) throw new Error("The app has no process.");

  const send = (command: SmokeCommand) => {
    child.send(command);
    return Date.now();
  };
  const nextReply = async () => {
    const reply: IteratorResult<Array<unknown>> = await Promise.race([
      replies.next(),
      NodeTimersPromises.setTimeout(STEP_MS, undefined, { ref: false }).then(() => {
        throw new Error("The app did not answer.");
      }),
    ]);
    return decodeReply(reply.value?.[0]);
  };
  const replyIs = async (expected: string) => {
    const reply = await nextReply();
    if (reply !== expected) throw unexpected(reply);
    return Date.now();
  };

  return {
    child,
    pid,
    address,
    send,
    replyIs,
    clock: async () => {
      send({ _tag: "Clock" });
      const reply = await nextReply();
      if (typeof reply === "string" || reply._tag !== "Clock") throw unexpected(reply);
      return reply.minute;
    },
    report: async (date: LocalDate) => {
      send({ _tag: "Report", date });
      const reply = await nextReply();
      if (typeof reply === "string" || reply._tag !== "Report") throw unexpected(reply);
      return reply;
    },
    snapshotsTaken: async () => {
      send({ _tag: "CountSnapshots" });
      const reply = await nextReply();
      if (typeof reply === "string" || reply._tag !== "Snapshots") throw unexpected(reply);
      return reply.taken;
    },
    /** Reads the menu as it is, and closes it when it is open. Only an opening refreshes it. */
    tray: async () => {
      send({ _tag: "ReadTray" });
      const reply = await nextReply();
      if (typeof reply === "string" || reply._tag !== "Tray") throw unexpected(reply);
      return reply;
    },
    clickTray: async (label: string) => {
      send({ _tag: "ClickTrayMenu", label });
      await replyIs("Clicked");
    },
    notifications: async () => {
      send({ _tag: "ReadNotifications" });
      const reply = await nextReply();
      if (typeof reply === "string" || reply._tag !== "Notifications") throw unexpected(reply);
      return reply.kept;
    },
    clickNotification: async (title: string) => {
      send({ _tag: "ClickNotification", title });
      await replyIs("Clicked");
    },
  };
};
export type App = Awaited<ReturnType<typeof startApp>>;

/** Quits as a person does. The next start needs the profile, so it waits for every process. */
export const quitFromTray = async (app: App) => {
  processTree(app.pid);
  app.send({ _tag: "ClickTrayMenu", label: "Keluar" });
  await exitOf(app.child, "The app");
  await waitFor("the app's processes to end", async () =>
    survivors().length === 0 ? true : undefined,
  );
};

export const hasNoWindow = async (app: App) => {
  if ((await openPage(app.address)) !== undefined) throw new Error("Genta opened a window.");
};

export const sleepUntil = (time: number) =>
  NodeTimersPromises.setTimeout(Math.max(0, time - Date.now()));

export const endEverything = async () => {
  for (const child of children) {
    if (child.pid !== undefined && child.exitCode === null) processTree(child.pid);
    child.kill();
  }
  await waitFor("the app's processes to end", async () =>
    survivors().length === 0 ? true : undefined,
  ).catch(() => {
    for (const { pid } of survivors()) process.kill(pid, "SIGKILL");
  });
  NodeFS.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
};
