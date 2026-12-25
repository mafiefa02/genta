import { type Command as Request, Snapshot } from "@genta/desktop/screen/contract";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as Subscription from "effect/ui/Subscription";
import * as HtmlCommand from "effect/ui/html/HtmlCommand";

import { Ask } from "./ask.ts";
import { dayPanel, DayPanel, shownDay, START, startButton } from "./day.ts";
import { type About, AppDef, AppMessage, type AppModel } from "./definition.ts";
import { Editor } from "./Editor.ts";
import { Genta } from "./genta.ts";
import {
  blindPanel,
  clock,
  isEmpty,
  isTroubled,
  nowPanel,
  ringButton,
  volumeSlider,
} from "./now.ts";
import { changedDays } from "./editing.ts";

const loseContact = (patience: Duration.Input) =>
  Stream.fromEffect(Effect.as(Effect.sleep(patience), AppMessage.LostContact()));

/** Genta speaks at once, and then whenever something changes, which its clock does every minute. */
const updates = Stream.unwrap(
  Effect.map(Genta, (genta) =>
    genta.updates.pipe(
      Stream.map((update) => {
        const message = Stream.make(AppMessage.ReceivedUpdate({ update }));
        return update._tag === "Snapshot"
          ? Stream.concat(message, loseContact("90 seconds"))
          : message;
      }),
      Stream.catchTags({
        NoContact: () => Stream.make(Stream.make(AppMessage.LostContact())),
      }),
      Stream.prepend([loseContact("10 seconds")]),
      Stream.switchMap((messages) => messages),
    ),
  ),
);

const sameSnapshot = Schema.toEquivalence(Snapshot);

const ask = (about: About, request: Request) =>
  Ask.make({ about, requests: [request] }).pipe(
    Command.map((failure) => AppMessage.CompletedAsk({ about, failure })),
  );

const focusDay = HtmlCommand.Focus.make({ ref: DayPanel }).pipe(Command.asNoop);

const receive = (model: AppModel, snapshot: Snapshot): AppModel => {
  const { contact, snapshot: last, volume, failure } = model;
  if (contact === "fine" && last !== null && sameSnapshot(last, snapshot)) return model;
  const hasNewSpeaker = last?.speaker === "absent" && snapshot.speaker === "present";
  return {
    ...model,
    contact: "fine",
    snapshot,
    volume: volume === snapshot.volume ? null : volume,
    failure: hasNewSpeaker && failure?.reason === "no-speaker" ? null : failure,
  };
};

export const App = AppDef.make({
  init: () => ({
    contact: "waiting" as const,
    snapshot: null,
    picked: null,
    editor: null,
    volume: null,
    failure: null,
  }),
  update: {
    ReceivedUpdate: ($, { update }) =>
      update._tag === "Snapshot"
        ? receive($.model, update.snapshot)
        : $.evolve({ contact: "unreadable" }),
    LostContact: ($) => $.evolve({ contact: "lost" }),
    ClickedRing: ($) => $.run(ask("sound", { _tag: "RingNow" })),
    ClickedStop: ($) => $.run(ask("sound", { _tag: "Stop" })),
    ClickedMute: ($, { muted }) => $.run(ask("mute", { _tag: "SetMuted", muted })),
    MovedVolume: ($, { volume }) => $.evolve({ volume }),
    ReleasedVolume: ($, { volume }) =>
      $.evolve({ volume }).run(ask("volume", { _tag: "SetVolume", volume })),
    ClickedDay: ($, { day }) => $.evolve({ picked: day }),
    ClickedEdit: ($, { day }) => $.evolve({ picked: day, editor: { day, add: false } }),
    ClickedAdd: ($, { day }) => $.evolve({ picked: day, editor: { day, add: true } }),
    ClickedResume: ($) => $.evolve({ editor: { day: null, add: false } }),
    ClickedApplyDraft: ($) => $.run(ask("schedule", { _tag: "Publish" })),
    ClickedDropDraft: ($) => $.run(ask("schedule", { _tag: "DiscardDraft" })),
    CompletedAsk: ($, { about, failure }) => {
      if (failure !== null) {
        const volume = about === "volume" ? null : $.model.volume;
        return $.evolve({ failure: { about, ...failure }, volume });
      }
      return $.evolve({ failure: (last) => (last?.about === about ? null : last) }).run(
        ...(about === "schedule" ? [focusDay] : []),
      );
    },
    AppliedEditor: ($, { days }) => {
      const { snapshot, picked } = $.model;
      const shown = snapshot && shownDay(snapshot, picked);
      const isShown = shown !== null && days.includes(shown);
      return $.evolve({ editor: null, picked: isShown ? picked : (days[0] ?? picked) }).run(
        focusDay,
      );
    },
    DroppedEditor: ($) => $.evolve({ editor: null }).run(focusDay),
  },
  subscriptions: () => [Subscription.make("updates", updates)],
  view: (h, model) => {
    const { contact, snapshot, editor } = model;
    if (contact === "waiting") return h.main.attr("aria-busy", "true");
    const main = h.main.class("flex h-full");
    const isBlind = contact !== "fine" || snapshot === null;
    const editorPanel =
      editor !== null &&
      snapshot !== null &&
      Editor(h, {
        key: "editor",
        props: {
          live: snapshot.live,
          draft: snapshot.draft,
          initialDay: editor.day,
          initialAdd: editor.add,
        },
        onEmit: {
          Applied: ({ days }) => AppMessage.AppliedEditor({ days }),
          Dropped: () => AppMessage.DroppedEditor(),
        },
      });
    if (isBlind) return main.children(blindPanel(h, model), editorPanel);
    if (editorPanel) return main.children(nowPanel(h, model, snapshot), editorPanel);
    const isUntouched =
      isEmpty(snapshot.live) && changedDays(snapshot.live, snapshot.draft).length === 0;
    if (!isUntouched || isTroubled(model)) {
      return main.children(nowPanel(h, model, snapshot), dayPanel(h, model, snapshot));
    }
    return h.main
      .class("flex h-full flex-col p-5")
      .children(
        clock(h, snapshot.minute),
        h.div
          .class("flex flex-1 flex-col items-center justify-center text-center")
          .children(
            h.h1.class("text-5xl").children("Belum ada bel"),
            h.p.class("mt-3 mb-7 callout font-normal").children(START),
            startButton(h, snapshot, "big"),
          ),
        h.div
          .class("flex items-end justify-between gap-5")
          .children(
            ringButton(h, snapshot),
            h.div
              .class("min-w-52")
              .children(
                volumeSlider(h, { held: model.volume, saved: snapshot.volume, isSaid: false }),
              ),
          ),
      );
  },
}).pipe(Component.provide(Ask.layer));
