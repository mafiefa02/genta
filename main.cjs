const { app, BrowserWindow } = require("electron");
const path = require("node:path"), url = require("node:url"), cp = require("node:child_process");
const log = (...a) => console.log(...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
app.on("window-all-closed", () => {});
if (process.argv.includes("--no-hw")) app.disableHardwareAcceleration();
const bell = url.pathToFileURL(path.join(__dirname, "bell.mp3")).href;
const open = async () => {
  const t0 = Date.now();
  const w = new BrowserWindow({ show: false, webPreferences: { preload: path.join(__dirname, "preload.cjs"), sandbox: true, backgroundThrottling: false, autoplayPolicy: "no-user-gesture-required" } });
  const got = []; let wake = () => {};
  w.webContents.ipc.on("m", (_e, x) => { got.push(x); wake(); });
  w.webContents.on("render-process-gone", (_e, d) => { got.push({ t: "gone", d }); wake(); });
  const wait = async (...ts) => { for (;;) { const x = got.find((g) => ts.includes(g.t)); if (x) return x; await new Promise((r) => { wake = r; setTimeout(r, 30000); }); } };
  await w.loadFile(path.join(__dirname, "player.html"));
  return { w, got, wait, ms: Date.now() - t0 };
};
const mem = () => {
  const m = app.getAppMetrics();
  const f = (p) => { if (process.platform === "win32") return p.memory.privateBytes / 1024; const o = cp.execFileSync("footprint", ["-f", "bytes", "-p", String(p.pid)], { encoding: "utf8" }); return Number(/Footprint: (\d+) B/.exec(o)[1]) / 1048576; };
  const parts = m.map((p) => [p.serviceName || p.type, Math.round(f(p))]);
  return parts.reduce((s, p) => s + p[1], 0) + " MB " + JSON.stringify(parts);
};
app.whenReady().then(async () => {
  log("start tz", new Date().getTimezoneOffset(), Intl.DateTimeFormat().resolvedOptions().timeZone);
  await sleep(4000); log("mem no window     ", mem());
  const opens = [];
  for (let i = 0; i < 4; i++) {
    const p = await open(); opens.push(p.ms);
    p.w.webContents.send("m", { load: bell, muted: true });
    const l = await p.wait("loaded", "error"); if (i === 0) log("loaded", JSON.stringify(l));
    const at = Date.now() + 1500; await sleep(at - Date.now()); const fired = Date.now() - at;
    const sent = Date.now(); p.w.webContents.send("m", { play: 1 });
    const pl = await p.wait("playing", "refused", "error");
    log(`run ${i}: open ${p.ms} ms, load ${l.ms} ms, timer +${fired} ms, ${pl.t} after ${pl.at - sent} ms ${pl.m || ""}`);
    if (i === 0) { await sleep(3000); log("mem while playing ", mem()); const e = await p.wait("ended", "error"); log("ended after", ((e.at - pl.at) / 1000).toFixed(2), "s, file says", l.duration); }
    p.w.destroy(); await sleep(2500);
  }
  log("mem after destroy ", mem());
  const k = await open(); await sleep(8000); log("mem idle kept     ", mem());
  k.w.webContents.send("m", { load: url.pathToFileURL(path.join(__dirname, "nope.mp3")).href });
  log("missing file:", JSON.stringify(await k.wait("error", "loaded")));
  k.w.destroy(); await sleep(4000); log("mem closed again  ", mem());
  if (process.platform === "win32") {
    const show = (s) => log(s, "| Date", new Date().getHours(), new Date().getTimezoneOffset(), "| Intl", Intl.DateTimeFormat().resolvedOptions().timeZone, new Intl.DateTimeFormat("en", { hour: "2-digit", hour12: false }).format());
    show("tz before");
    for (const z of ["SE Asia Standard Time", "Tokyo Standard Time"]) { cp.execFileSync("tzutil", ["/s", z]); await sleep(3000); show("tz " + z); }
  }
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(path.join(app.getPath("temp"), "genta-probe-" + process.pid + ".db"));
  log("sqlite", db.prepare("select sqlite_version() v").get().v, db.prepare("PRAGMA journal_mode=WAL").get(), db.prepare("PRAGMA synchronous").get(), db.prepare("PRAGMA foreign_keys").get());
  app.exit(0);
});
