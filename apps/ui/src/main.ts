import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as BrowserHost from "effect/ui/html/BrowserHost";

import { App } from "./App.ts";

const root = document.getElementById("app");
if (root === null) throw new Error("index.html has no #app element.");
BrowserHost.mount(App, {}, root).pipe(Layer.launch, Effect.runFork);
