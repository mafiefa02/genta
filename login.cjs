const { app } = require("electron"); const cp = require("node:child_process");
app.setAppUserModelId("com.mafiefa.genta");
const args = ["--hidden"]; const show = (s) => console.log(s, JSON.stringify(app.getLoginItemSettings({ args })));
const reg = () => { for (const k of ["Run", "Explorer\\StartupApproved\\Run"]) { const r = cp.spawnSync("reg", ["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\" + k], { encoding: "utf8" }); console.log(r.stdout.trim() || r.stderr.trim()); } };
app.whenReady().then(() => { show("before"); app.setLoginItemSettings({ openAtLogin: true, args }); show("on"); reg();
 app.setLoginItemSettings({ openAtLogin: true, enabled: false, args }); show("disabled"); reg();
 app.setLoginItemSettings({ openAtLogin: false, args }); show("removed"); reg(); app.exit(0); });
