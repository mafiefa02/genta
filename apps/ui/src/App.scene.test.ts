import { describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import * as Locator from "effect/ui/testing/Locator";

import { App } from "./App.ts";

describe("App", () => {
  it.effect("says what will appear here", () =>
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(App, {});
      scene
        .expect(HtmlLocator.role("heading"))
        .toHaveText("Genta")
        .expect(Locator.text("Jadwal bel sekolah akan ditampilkan di sini."))
        .toExist();
    }),
  );
});
