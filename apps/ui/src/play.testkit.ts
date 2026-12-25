import type { Weekday } from "@genta/desktop/bells/localTime";
import type { Snapshot } from "@genta/desktop/screen/contract";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { HtmlLocator, HtmlPlay, TestGlobalEvents } from "effect/ui/html/testing";
import * as Locator from "effect/ui/testing/Locator";
import * as TestHost from "effect/ui/testing/TestHost";

import { App } from "./App.ts";
import { type makeFakeGenta, snapshotOf } from "./fakeGenta.ts";
import { Genta } from "./genta.ts";
import { Undated } from "./undated.ts";

export type Fake = ReturnType<typeof makeFakeGenta>;

export const button = (name: string | RegExp) => HtmlLocator.role("button", { name });
export const field = (name: string | RegExp) => HtmlLocator.role("textbox", { name });
export const heading = HtmlLocator.role("heading");
export const alert = HtmlLocator.role("alert");
export const slider = HtmlLocator.role("slider");
export const row = (time: string) =>
  Locator.make(`the bell of ${time}`, (root) =>
    Locator.elements(root).filter(
      (node) => node.tag === "li" && Locator.textOf(node).startsWith(time),
    ),
  );

export const open = Effect.fnUntraced(function* (fake: Fake) {
  const services = yield* Layer.build(Layer.merge(Genta.layer(fake.bridge), Undated.layer));
  const play = yield* HtmlPlay.make(App, {}).pipe(Effect.provide(services));
  const values = (names: RegExp) =>
    Locator.all(play.root.container, field(names)).map((node) => HtmlLocator.value(node));
  return Object.assign(play, {
    fake,
    /** What the user finds in the list, from top to bottom. */
    bells: () => values(/^Jam/).map((time, index) => `${time} ${values(/^Nama bel/)[index]}`),
    fill: Effect.fnUntraced(function* (name: string | RegExp, text: string) {
      yield* play.focus(field(name));
      yield* play.type(field(name), text);
      yield* play.blur(field(name));
    }),
    drafts: (day: Weekday) =>
      fake.commands.flatMap((command) =>
        command._tag === "SaveDraft"
          ? [command.week[day].map(({ time, name }) => `${time} ${name}`)]
          : [],
      ),
    sent: () => fake.commands.map(({ _tag }) => _tag),
  });
});

export const show = (changes: Partial<Snapshot>) =>
  ({ _tag: "Snapshot", snapshot: snapshotOf(changes) }) as const;

// The storage outlives a page, as it does in the window.
export const Host = Layer.merge(
  TestGlobalEvents.layer.pipe(Layer.provideMerge(TestHost.layer())),
  KeyValueStore.layerMemory,
);
