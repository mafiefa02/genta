import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as BrowserHost from "effect/ui/html/BrowserHost";

import { App } from "./App.ts";

// index.html has the element.
BrowserHost.mount(App, {}, document.getElementById("app")!).pipe(Layer.launch, Effect.runFork);
