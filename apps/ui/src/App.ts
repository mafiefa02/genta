import { dateOf } from "@genta/desktop/bells/localTime";
import type { CalendarRowId } from "@genta/desktop/bells/schedule";
import { Snapshot } from "@genta/desktop/screen/contract";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as Subscription from "effect/ui/Subscription";
import * as HtmlCommand from "effect/ui/html/HtmlCommand";

import { type About, Ask, FORGET_LEFTOVERS, type Requests } from "./ask.ts";
import { CalendarPanel } from "./Calendar.ts";
import { dayPanel, DayPanel, isUntouched, shownDay, START, startButton } from "./day.ts";
import { AppDef, AppMessage, type AppModel, Task } from "./definition.ts";
import * as Dates from "./dates.ts";
import { Editor } from "./Editor.ts";
import { Genta } from "./genta.ts";
import { blindPanel, clock, isTroubled, nowPanel, ringButton, volumeSlider } from "./now.ts";
import { EditorStart } from "./placed.ts";
import { draftOf, liveOf, waitingIn } from "./plan.ts";
import { Leftovers, NO_LEFTOVERS, Undated } from "./undated.ts";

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

const ask = (about: About, ...requests: Requests) =>
  Ask.make({ about, requests }).pipe(
    Command.map((failure) => AppMessage.CompletedAsk({ about, failure })),
  );

const askAboutEnding = (request: Requests[number], ended: CalendarRowId | null) =>
  // An edit that the click on the button ended has to be saved before the row ends.
  Ask.make({ about: "schedule", requests: [request] }).pipe(
    Command.map((failure) => AppMessage.CompletedEnding({ failure, ended })),
  );

class ReadLeftovers extends Command.Service<ReadLeftovers>()("@genta/ui/App/ReadLeftovers", {
  success: AppMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const undated = yield* Undated;
      return () =>
        Effect.map(undated.read, (leftovers) => AppMessage.FoundLeftovers({ leftovers }));
    }),
  );
}

/** Keeps the day of an early end, so that the way back does not stay in sight for weeks. */
class NoteEnd extends Command.Service<NoteEnd>()("@genta/ui/App/NoteEnd", {
  args: { ended: Leftovers.fields.ended },
  success: AppMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const undated = yield* Undated;
      return ({ ended }) =>
        // Without the note, the way back stays for longer, which takes nothing from the user.
        Effect.ignore(undated.keep({ ended })).pipe(
          Effect.andThen(undated.read),
          Effect.map((leftovers) => AppMessage.FoundLeftovers({ leftovers })),
        );
    }),
  );
}

const focusDay = HtmlCommand.Focus.make({ ref: DayPanel }).pipe(Command.asNoop);

const receive = (model: AppModel, snapshot: Snapshot): AppModel => {
  const { contact, snapshot: last, volume, failure } = model;
  if (contact === "fine" && last !== null && sameSnapshot(last, snapshot)) return model;
  // What it said was true about the screen of that minute.
  const isOver = failure?.reason === "outdated" && last?.minute !== snapshot.minute;
  const hasNewSpeaker = last?.speaker === "absent" && snapshot.speaker === "present";
  return {
    ...model,
    contact: "fine",
    snapshot,
    volume: volume === snapshot.volume ? null : volume,
    failure: isOver || (hasNewSpeaker && failure?.reason === "no-speaker") ? null : failure,
  };
};

/** Goes on with the first thing that waits. Dates come first, because they can hold up the rest. */
const resume = ({ snapshot, leftovers }: AppModel) => {
  const editor = Task.Bells({ initial: EditorStart.Resume() });
  if (snapshot === null) return null;
  const { days, start } = waitingIn(liveOf(snapshot), draftOf(snapshot));
  const isAboutBells = leftovers.bells !== null || days.length > 0 || start !== null;
  return leftovers.dates.length === 0 && isAboutBells
    ? editor
    : Task.Calendar({ startsWithLater: false });
};

export const App = AppDef.make({
  init: ($) =>
    $.set({
      contact: "waiting",
      snapshot: null,
      picked: null,
      leftovers: NO_LEFTOVERS,
      task: null,
      volume: null,
      failure: null,
    }).run(ReadLeftovers.make()),
  update: {
    ReceivedUpdate: ($, { update }) =>
      update._tag === "Snapshot"
        ? receive($.model, update.snapshot)
        : $.evolve({ contact: "unreadable" }),
    FoundLeftovers: ($, { leftovers }) => $.evolve({ leftovers }),
    LostContact: ($) => $.evolve({ contact: "lost" }),
    ClickedRing: ($) => $.run(ask("sound", { _tag: "RingNow" })),
    ClickedStop: ($) => $.run(ask("sound", { _tag: "Stop" })),
    ClickedStopHearing: ($) => $.run(ask("sound", { _tag: "StopHearing" })),
    TookUsual: ($, { sound }) => $.run(ask("usualSound", { _tag: "ChooseUsualSound", sound })),
    ClickedMute: ($, { muted }) => $.run(ask("mute", { _tag: "SetMuted", muted })),
    MovedVolume: ($, { volume }) => $.evolve({ volume }),
    ReleasedVolume: ($, { volume }) =>
      $.evolve({ volume }).run(ask("volume", { _tag: "SetVolume", volume })),
    ClickedDay: ($, { day }) => $.evolve({ picked: day }),
    ClickedEdit: ($, { day, initial }) => $.evolve({ picked: day, task: Task.Bells({ initial }) }),
    ClickedCalendar: ($) => $.evolve({ task: Task.Calendar({ startsWithLater: false }) }),
    ClickedLater: ($) => $.evolve({ task: Task.Calendar({ startsWithLater: true }) }),
    ClickedResume: ($) => $.evolve({ task: resume($.model) }),
    ClickedEnd: ($, { id }) => $.run(askAboutEnding({ _tag: "EndRow", id }, id)),
    ClickedUndoEnd: ($) => $.run(askAboutEnding({ _tag: "UndoEnd" }, null)),
    ClickedApplyDraft: ($) => $.run(ask("schedule", { _tag: "Publish" })),
    ClickedDropDraft: ($) => $.run(ask("schedule", { _tag: "DiscardDraft" }, FORGET_LEFTOVERS)),
    CompletedAsk: ($, { about, failure }) => {
      if (failure !== null) {
        const volume = about === "volume" ? null : $.model.volume;
        return $.evolve({ failure: { about, ...failure }, volume });
      }
      const cleared = $.evolve({ failure: (last) => (last?.about === about ? null : last) });
      return about === "schedule"
        ? cleared.evolve({ leftovers: ({ ended }) => ({ ...NO_LEFTOVERS, ended }) }).run(focusDay)
        : cleared;
    },
    CompletedEnding: ($, { failure, ended }) => {
      const { snapshot } = $.model;
      if (failure !== null && failure.reason !== "outdated") {
        return $.evolve({ failure: { about: "ending", ...failure } });
      }
      // An open list still has the row. The draft and the page hold everything else of it.
      return $.evolve({
        failure: failure && { about: "ending", ...failure },
        task: null,
      }).run(
        failure === null && ended !== null && snapshot !== null
          ? NoteEnd.make({ ended: { id: ended, on: dateOf(snapshot.minute) } })
          : ReadLeftovers.make(),
        focusDay,
      );
    },
    AppliedEditor: ($, { days }) => {
      const { snapshot, picked, leftovers } = $.model;
      const shown = snapshot && shownDay(snapshot, picked);
      const isShown = shown !== null && days.includes(shown);
      return $.evolve({
        task: null,
        // The page has forgotten them by now, and the news of it takes a moment.
        leftovers: { ...leftovers, bells: null },
        picked: isShown ? picked : (days[0] ?? picked),
      }).run(ReadLeftovers.make(), focusDay);
    },
    DroppedEditor: ($) =>
      $.evolve({ task: null, leftovers: (last) => ({ ...last, bells: null }) }).run(
        ReadLeftovers.make(),
        focusDay,
      ),
    LeftEditor: ($) => $.evolve({ task: null }).run(ReadLeftovers.make(), focusDay),
    ClosedCalendar: ($) => $.evolve({ task: null }).run(ReadLeftovers.make(), focusDay),
  },
  subscriptions: () => [Subscription.make("updates", updates)],
  view: (h, model) => {
    const { contact, snapshot, task, leftovers } = model;
    if (contact === "waiting") return h.main.attr("aria-busy", "true");
    const main = h.main.class("flex h-full");
    const isBlind = contact !== "fine" || snapshot === null;
    const taskPanel =
      task !== null &&
      snapshot !== null &&
      Task.match(task, {
        Bells: ({ initial }) =>
          Editor(h, {
            key: "editor",
            props: {
              snapshot,
              initial,
              initialUndated: leftovers.bells,
              initialListing: Dates.listingOf(snapshot.calendar.draft, leftovers.dates),
              isInCalendar: false,
            },
            onEmit: {
              Applied: ({ days }) => AppMessage.AppliedEditor({ days }),
              Dropped: () => AppMessage.DroppedEditor(),
              Left: () => AppMessage.LeftEditor(),
            },
          }),
        Calendar: ({ startsWithLater }) =>
          CalendarPanel(h, {
            key: "calendar",
            props: {
              snapshot,
              initialUnfinished: leftovers.dates,
              initialUndated: leftovers.bells,
              startsWithLater,
            },
            onEmit: { Closed: () => AppMessage.ClosedCalendar() },
          }),
      });
    if (isBlind) return main.children(blindPanel(h, model), taskPanel);
    if (taskPanel) return main.children(nowPanel(h, model, snapshot), taskPanel);
    if (!isUntouched(model, snapshot) || isTroubled(model)) {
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
}).pipe(Component.provide(Layer.mergeAll(Ask.layer, ReadLeftovers.layer, NoteEnd.layer)));
