const { ipcRenderer } = require("electron");
let audio;
ipcRenderer.on("m", async (_e, m) => {
  const t0 = Date.now();
  const send = (x) => ipcRenderer.send("m", { ...x, at: Date.now() });
  if (m.load) {
    audio = new Audio(m.load); audio.muted = m.muted; audio.preload = "auto";
    audio.addEventListener("canplaythrough", async () => {
      const d = await navigator.mediaDevices.enumerateDevices();
      send({ t: "loaded", ms: Date.now() - t0, duration: audio.duration, outputs: d.filter((x) => x.kind === "audiooutput").map((x) => x.label) });
    }, { once: true });
    audio.addEventListener("error", () => send({ t: "error", m: audio.error?.message }));
    audio.addEventListener("playing", () => send({ t: "playing" }));
    audio.addEventListener("ended", () => send({ t: "ended" }));
  }
  if (m.play) audio.play().catch((e) => send({ t: "refused", m: String(e) }));
});
