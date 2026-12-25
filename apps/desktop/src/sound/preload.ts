/// <reference lib="dom" />
import { ipcRenderer } from "electron";

// Only the types, because importing Effect would load it into the window too.
import type { Volume } from "../bells/soundPlayer.ts";
import type { SoundEvent } from "./soundEvent.ts";

const report = (event: SoundEvent) => ipcRenderer.send("sound", event);

const hasSpeaker = async () => {
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices.some((device) => device.kind === "audiooutput");
};

const reportBroken = (cause: unknown) => report({ _tag: "Broken", reason: String(cause) });

const load = async () => {
  if (!(await hasSpeaker())) {
    report({ _tag: "NoSpeaker" });
    return;
  }
  const audio = new Audio(new URLSearchParams(location.search).get("sound") ?? "");
  audio.addEventListener("canplaythrough", () => report({ _tag: "Loaded" }), { once: true });
  audio.addEventListener("error", () => reportBroken(audio.error?.message));
  audio.addEventListener("timeupdate", () => report({ _tag: "Playing" }));
  audio.addEventListener("ended", () => {
    // Chromium plays on in silence when the speaker goes away, and still reports the end.
    hasSpeaker().then((present) => report({ _tag: present ? "Ended" : "NoSpeaker" }), reportBroken);
  });
  ipcRenderer.on("play", (_event, volume: Volume) => {
    audio.volume = volume / 100;
    audio.play().catch(reportBroken);
  });
};

load().catch(reportBroken);
