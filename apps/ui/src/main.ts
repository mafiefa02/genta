import type { CalendarBridge } from "@genta/desktop/screen/bridge";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as BrowserHost from "effect/ui/html/BrowserHost";

import { App } from "./App.ts";
import { Genta } from "./genta.ts";
import { Undated } from "./undated.ts";

declare global {
  interface Window {
    /** The preload script puts it there. */
    readonly genta?: CalendarBridge;
  }
}

const isDark = matchMedia("(prefers-color-scheme: dark)");
const followTheme = () => document.documentElement.classList.toggle("dark", isDark.matches);
isDark.addEventListener("change", followTheme);
followTheme();

const root = document.getElementById("app");
if (root === null) throw new Error("index.html has no #app element.");

/** A plain browser has no Genta, so `pnpm --filter @genta/ui dev` shows a fake one. */
const fakeBridge = async () => (await import("./dev.ts")).bridge;

const bridge = window.genta ?? (import.meta.env.DEV ? await fakeBridge() : undefined);
BrowserHost.mount(App, {}, root).pipe(
  Layer.provide([
    bridge ? Genta.layer(bridge) : Genta.layerMissing,
    Undated.layer.pipe(Layer.provide(KeyValueStore.layerStorage(() => localStorage))),
  ]),
  Layer.launch,
  Effect.runFork,
);
