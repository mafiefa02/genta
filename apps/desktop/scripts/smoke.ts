// oxlint-disable eslint/no-await-in-loop -- each loop polls a running app, one question at a time
// Without options this runs the built app unpackaged. `--executable <Genta.exe>` runs an installed
// one. Switches after `--` go to Chromium, to compare their memory. On Windows the script turns
// every VB-CABLE speaker off and on, so run it only on a computer that is set up for it, as in CI.
import * as Schema from "effect/Schema";
import * as NodeChildProcess from "node:child_process";
import * as NodeEvents from "node:events";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";
import * as NodeUtil from "node:util";

import { SoundFile } from "../src/bells/soundPlayer.ts";
import type { SoundCommand } from "../src/sound/soundCheck.ts";
import { electronExecutable } from "./electronExecutable.ts";
import { startSpeakerMeter } from "./speakerMeter.ts";

const PAGE_TEXT = "Genta";
const STEP_MS = 30_000;
const isWindows = process.platform === "win32";

// `afinfo` reads this length from the file.
const BELL_MS = 8490;
const SPEAKER_LAG_MS = 500;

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
    Schema.Struct({ id: Schema.String, type: Schema.String, webSocketDebuggerUrl: Schema.String }),
  ),
);
const decodeEvaluated = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({ result: Schema.Struct({ result: Schema.Struct({ value: Schema.String }) }) }),
  ),
);

// Nobody should hear a bell while someone develops Genta.
const mute = isWindows ? [] : ["--mute-audio"];

const launch = (args: ReadonlyArray<string>) => {
  const child = NodeChildProcess.spawn(executable, [...appArgs, ...switches, ...mute, ...args], {
    env,
    // The message channel makes the app answer `soundCheck.ts` commands.
    stdio: ["ignore", "inherit", "pipe", "ipc"],
  });
  const { stderr } = child;
  if (stderr === null) throw new Error("The app has no error output.");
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

const measure = async (state: string, root: number) => {
  const memory = await settledMemory(root);
  if (!memory.some((each) => each.process.pid === root)) {
    throw new Error(`${state}: the app is not running.`);
  }
  return { state, memory, megabytes: total(memory) };
};

const pnpDevice = (verb: "Disable" | "Enable") =>
  powershell(
    `Get-PnpDevice -Class MEDIA | Where-Object HardwareID -contains 'VBAudioVACWDM' | ${verb}-PnpDevice -Confirm:$false`,
  );

const rendererEnds = (root: number, what: string) =>
  waitFor(what, async () => {
    const tree = processTree(root);
    if (tree.length === 0) throw new Error("The app ended.");
    return tree.some(isRenderer) ? undefined : true;
  });

const checkSounds = async (app: NodeChildProcess.ChildProcess, root: number) => {
  const soundsDir = NodePath.join(userDataDir, "sounds");
  const bell = NodePath.join(import.meta.dirname, "../src/sound/assets/bell.mp3");
  NodeFS.mkdirSync(soundsDir);
  // A URL gives `#` and `%` a meaning, and a file name does not.
  NodeFS.copyFileSync(bell, NodePath.join(soundsDir, "Bel #1 50%.mp3"));
  NodeFS.writeFileSync(NodePath.join(soundsDir, "damaged.mp3"), Buffer.alloc(50_000, "genta"));

  const meter = isWindows ? await startSpeakerMeter() : undefined;
  const replies = NodeEvents.EventEmitter.on(app, "message", {
    signal: AbortSignal.timeout(4 * 60_000),
  });
  const send = (command: SoundCommand) => {
    app.send(command);
    return Date.now();
  };
  const replyIs = async (expected: string) => {
    const reply: IteratorResult<Array<unknown>> = await replies.next();
    const answer = reply.value?.[0];
    if (answer !== expected) throw new Error(`Expected ${expected}, and got ${String(answer)}.`);
    return Date.now();
  };
  const staysSilent = (since: number, what: string) => {
    if (meter?.firstSoundAfter(since) !== undefined) throw new Error(`${what} made a sound.`);
  };

  try {
    const cold = send({ _tag: "Ready", sound: null });
    const coldReady = await replyIs("Ready");
    const loaded = await measure("Sound window open, bell loaded", root);
    staysSilent(cold, "Getting a bell ready");
    send({ _tag: "Stop" });
    await replyIs("Interrupted");
    await rendererEnds(root, "the sound window to end");
    const after = await measure("In the tray, after a sound", root);
    console.log(`ok: a bell gets ready without a sound (${coldReady - cold} ms, first time)`);

    send({ _tag: "Warm" });
    await replyIs("Warm");
    const asked = send({ _tag: "Play", sound: null });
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
    if (heard !== undefined && last !== undefined) {
      console.log(
        `The speaker had sound for ${last - heard} ms, until ${last - started - played} ms after the end.`,
      );
    }
    const refused = Date.now();
    send({ _tag: "Ready", sound: SoundFile.make("missing.mp3") });
    await replyIs("SoundUnplayable");
    send({ _tag: "Ready", sound: SoundFile.make("damaged.mp3") });
    await replyIs("SoundUnplayable");
    app.send({ _tag: "Ready", sound: "../settings.json" });
    await replyIs("SchemaError");
    await NodeTimersPromises.setTimeout(SPEAKER_LAG_MS);
    staysSilent(refused, "An unplayable sound");
    console.log("ok: a missing file, a damaged file, and a path are refused without a sound");

    const interrupted = send({ _tag: "Play", sound: SoundFile.make("Bel #1 50%.mp3") });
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

    if (meter !== undefined) {
      send({ _tag: "Play", sound: null });
      await replyIs("Ready");
      await NodeTimersPromises.setTimeout(2000);
      pnpDevice("Disable");
      await replyIs("PlayerFailed");
      await waitFor("the speaker to go", async () => (meter.hasSpeaker() ? undefined : true));
      send({ _tag: "Ready", sound: null });
      await replyIs("NoSpeaker");
      pnpDevice("Enable");
      await waitFor("the speaker to return", async () => (meter.hasSpeaker() ? true : undefined));
      send({ _tag: "Play", sound: null });
      await replyIs("Ready");
      await replyIs("Rang");
      console.log("ok: no speaker is noticed, and a speaker that returns works again");
    }
    return [loaded, after];
  } finally {
    meter?.stop();
  }
};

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

const child = launch(["--remote-debugging-port=0"]);
let second: ReturnType<typeof launch> | undefined;
try {
  await NodeEvents.EventEmitter.once(child, "spawn");
  const pid = child.pid;
  if (pid === undefined) throw new Error("The app has no process.");

  const address = await devToolsAddress(child);
  const page = await visiblePage(address);
  console.log("ok: the window opens and shows its page");
  const open = await measure("Window open", pid);

  await closeWindow(pid, address, page.id);
  await rendererEnds(pid, "the renderer to end");
  const tray = await measure("In the tray", pid);
  if (tray.memory.some((each) => isRenderer(each.process))) {
    throw new Error("A renderer came back in the tray.");
  }
  console.log("ok: closing the window ends its renderer and leaves the app running");

  const sounds = await checkSounds(child, pid);

  second = launch([]);
  second.stderr.pipe(process.stderr);
  await exitOf(second, "The second launch");
  await visiblePage(address);
  console.log("ok: a second launch exits and brings the window back");

  report([open, tray, ...sounds]);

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
  await waitFor("the app's processes to end", async () =>
    survivors().length === 0 ? true : undefined,
  ).catch(() => {
    for (const { pid } of survivors()) process.kill(pid, "SIGKILL");
  });
  NodeFS.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
