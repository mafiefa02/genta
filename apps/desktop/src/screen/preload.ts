/// <reference lib="dom" />
import { contextBridge, ipcRenderer } from "electron";

// Only the types, because importing Effect would load it into the window too.
import type { CalendarBridge, Update } from "./bridge.ts";

const bridge: CalendarBridge = {
  run: (command: unknown) => ipcRenderer.invoke("command", command),
  subscribe: (listener) => {
    // Each subscriber has its own channel, and Chromium closes the channel when the page goes away.
    const { port1, port2 } = new MessageChannel();
    port1.addEventListener("message", ({ data }: MessageEvent<typeof Update.Encoded>) =>
      listener(data),
    );
    port1.start();
    ipcRenderer.postMessage("subscribe", null, [port2]);
    return () => port1.close();
  },
};

contextBridge.exposeInMainWorld("genta", bridge);
