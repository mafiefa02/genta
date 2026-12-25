import { BellSound, SHIPPED_BELL, soundOf } from "@genta/desktop/bells/schedule";
import { Snapshot, SoundCommand } from "@genta/desktop/screen/contract";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as HtmlCommand from "effect/ui/html/HtmlCommand";
import * as ListNavigation from "effect/ui/kit/ListNavigation";
import { Popover, PopoverDismissReason } from "effect/ui/kit/Popover";

import { Answer, AskSound } from "./ask.ts";
import { aboutAnswer, CANNOT_CHECK } from "./complaints.ts";
import { Icon } from "./parts.ts";
import { chosenUsual, isLost, nameOf, SoundFile } from "./sounds.ts";

const MenuMessage = UiSchema.TaggedEnum({
  RequestedOpen: {},
  RequestedClose: { reason: PopoverDismissReason },
  PressedArrow: { to: Schema.Int },
  ClickedSound: { sound: BellSound },
  ClickedHear: { sound: BellSound },
  ClickedStop: {},
  ClickedRemove: { sound: SoundFile },
  ClickedAdd: {},
  CompletedAsk: { request: SoundCommand, answer: Answer },
});

const MenuEvents = UiSchema.TaggedEnum({ Took: { sound: BellSound } });

const Props = Schema.Struct({
  snapshot: Snapshot,
  /** The bell that can differ from the others, or `null` for the usual sound of them all. */
  bell: Schema.NullOr(Schema.Struct({ label: Schema.String, sound: BellSound })),
});
type Props = typeof Props.Type;

const MenuDef = Html.component({
  name: "SoundMenu",
  props: Props,
  model: Schema.Struct({
    isOpen: Schema.Boolean,
    /** The file window of the system is open. */
    isAdding: Schema.Boolean,
    problem: Schema.NullOr(Schema.String),
  }),
  message: MenuMessage,
  events: MenuEvents,
});

const Option = Html.ref("Option", "button");

const ask = (request: SoundCommand) =>
  AskSound.make({ request }).pipe(
    Command.map((answer) => MenuMessage.CompletedAsk({ request, answer })),
  );

const chosenOf = ({ snapshot, bell }: Props) =>
  bell === null ? chosenUsual(snapshot.sounds) : bell.sound;

/** What can be chosen. For a bell, `null` is the way back to the usual sound. */
const optionsOf = (props: Props): ReadonlyArray<BellSound> => {
  const { sounds } = props.snapshot;
  const all = [SHIPPED_BELL, ...sounds.added.map(({ sound }) => sound)] as const;
  if (props.bell === null) return all;
  const usual = chosenUsual(sounds);
  return [null, ...all.filter((each) => each !== usual || each === props.bell?.sound)];
};

const canHear = ({ volume, speaker, sounding, sounds }: Snapshot) =>
  volume > 0 && speaker !== "absent" && (!sounding || sounds.heard !== null);

const close = MenuDef.update(($) => $.evolve({ isOpen: false }).run(ask({ _tag: "StopHearing" })));

const update = MenuDef.update({
  RequestedOpen: ($) => $.evolve({ isOpen: true, problem: null }),
  RequestedClose: ($, { reason }) =>
    // The file window takes the focus away, and gives it back.
    $.model.isAdding && reason === "focus-out" ? $.model : $.combine(close),
  PressedArrow: ($, { to }) =>
    $.run(HtmlCommand.Focus.make({ ref: Option.at(to) }).pipe(Command.asNoop)),
  ClickedSound: ($, { sound }) => {
    const isSame = sound === chosenOf($.props);
    return $.combine(close, (step) =>
      isSame ? step.model : step.emit(MenuEvents.Took({ sound })),
    );
  },
  ClickedHear: ($, { sound }) =>
    $.evolve({ problem: null }).run(ask({ _tag: "HearSound", sound: soundOf(sound, null) })),
  ClickedStop: ($) => $.run(ask({ _tag: "StopHearing" })),
  ClickedRemove: ($, { sound }) =>
    $.evolve({ problem: null }).run(ask({ _tag: "RemoveSound", sound })),
  ClickedAdd: ($) => {
    if ($.model.isAdding) return $.model;
    // The person would look for a file only to hear that Genta cannot take it.
    if ($.props.snapshot.speaker === "absent") return $.evolve({ problem: CANNOT_CHECK });
    return $.evolve({ isAdding: true, problem: null }).run(ask({ _tag: "AddSound" }));
  },
  CompletedAsk: ($, { request, answer }) => {
    const done = $.evolve({
      isAdding: (last) => (request._tag === "AddSound" ? false : last),
      problem: (last) => aboutAnswer(request, answer) ?? last,
    });
    return answer._tag === "Added" && $.props.bell !== null
      ? done.emit(MenuEvents.Took({ sound: answer.sound }))
      : done;
  },
});

const iconButton = "grid size-7 shrink-0 cursor-pointer place-items-center rounded-md";

const playButton = MenuDef.fragment((h, option: BellSound) => {
  const { snapshot } = h.props;
  const { heard } = snapshot.sounds;
  const sound = soundOf(option, null);
  const isHeard = heard !== null && heard.sound === sound;
  const label = isHeard ? "Hentikan" : "Dengarkan";
  return h.button
    .attrs({ type: "button", title: label, "aria-label": `${label} ${nameOf(sound)}` })
    .class(
      iconButton,
      "disabled:pointer-events-none disabled:text-(--neutral-7)",
      isHeard
        ? "bg-primary text-primary-foreground hover:bg-primary-hover"
        : "text-muted-foreground hover:bg-(--neutral-6) hover:text-foreground",
    )
    .disabled(!isHeard && !canHear(snapshot))
    .on("click", isHeard ? MenuMessage.ClickedStop() : MenuMessage.ClickedHear({ sound: option }))
    .children(Icon(h, isHeard ? "stop" : "play", "size-3.5"));
});

/** The end of a line: the bells that still need the sound, or the button that removes it. */
const useOf = MenuDef.fragment((h, option: BellSound) => {
  const { sounds } = h.props.snapshot;
  const added = sounds.added.find(({ sound }) => sound === option);
  const isUsual = option === chosenUsual(sounds);
  if (added === undefined || isUsual) return null;
  const { sound, bells, isUsed } = added;
  if (isUsed) {
    const count = bells.draft || bells.live;
    return count > 0 ? `${count} bel` : "Dipakai";
  }
  // Genta knows nothing yet of a bell without a weekday.
  if (option === chosenOf(h.props)) return null;
  return h.button
    .attrs({
      type: "button",
      title: "Hapus suara",
      "aria-label": `Hapus suara ${nameOf(sound)}`,
    })
    .class(iconButton, "text-faint hover:bg-(--neutral-6) hover:text-foreground")
    .on("click", MenuMessage.ClickedRemove({ sound }))
    .children(Icon(h, "cross", "size-3.5"));
});

/** Moves through the list from the place `at`. The last place is the button below it. */
const arrows =
  (at: number, last: number) =>
  ({ key }: Html.KeyPayload) => {
    const to = ListNavigation.target(key, { at, last });
    return to === undefined ? undefined : MenuMessage.PressedArrow({ to });
  };

const line = "h-8 cursor-pointer rounded-md items-center gap-2 pl-2 text-left -outline-offset-2";

export const SoundMenu = MenuDef.make({
  init: () => ({ isOpen: false, isAdding: false, problem: null }),
  update,
  view: (h, model) => {
    const { snapshot, bell } = h.props;
    const { sounds } = snapshot;
    const chosen = chosenOf(h.props);
    const options = optionsOf(h.props);
    const last = options.length;
    const isUsual = chosen === null;
    const sound = soundOf(chosen, null);
    const isGone = !isUsual && isLost(sound, sounds);
    const says = isUsual ? "suara biasa" : `${nameOf(sound)}${isGone ? ", hilang" : ""}`;
    const labelOf = (option: BellSound) =>
      option === null
        ? `Suara biasa (${nameOf(sounds.usual.draft)})`
        : nameOf(soundOf(option, null));
    const name = h.span.class("min-w-0 flex-1 truncate").children(nameOf(sound));
    return Popover(h, {
      props: {
        open: model.isOpen,
        align: bell === null ? "start" : "end",
        sideOffset: 4,
        collisionPadding: 8,
      },
      onEmit: {
        RequestedOpen: () => MenuMessage.RequestedOpen(),
        RequestedClose: ({ reason }) => MenuMessage.RequestedClose({ reason }),
        Settled: () => undefined,
      },
      view: (popover) => {
        const trigger = popover.trigger({ element: h.button });
        const list = h.ul.class("max-h-60 overflow-y-auto overscroll-contain").children(
          options.map((option, index) => {
            const file = soundOf(option, null);
            const isOn = option === chosen;
            const button = h.button
              .ref(Option.at(index))
              .attrs({
                type: "button",
                title: labelOf(option),
                "aria-pressed": `${isOn}`,
              })
              .class("flex min-w-0 flex-1", line)
              .on("click", MenuMessage.ClickedSound({ sound: option }))
              .on("keydown", arrows(index, last), { preventDefault: true })
              .children(
                h.span.class("size-4 shrink-0 text-accent-text").children(isOn && Icon(h, "check")),
                h.span.class("truncate").children(labelOf(option)),
              );
            return h.li
              .key(option ?? "usual")
              .class("flex items-center gap-0.5 rounded-md pr-0.5 hover:bg-accent")
              .children(
                isOn ? popover.initialFocus(button) : button,
                option !== null &&
                  (isLost(file, sounds)
                    ? h.span.class("px-1.5 text-xs text-warning").children("Hilang")
                    : playButton(h, option)),
                option !== null &&
                  sounds.added.length > 0 &&
                  h.span
                    .class(
                      "grid min-w-11 shrink-0 place-items-center text-xs whitespace-nowrap text-muted-foreground",
                    )
                    .children(useOf(h, option)),
              );
          }),
        );
        return h.span.class("contents").children(
          bell === null
            ? trigger
                .attrs({
                  type: "button",
                  title: nameOf(sound),
                  "aria-label": `Suara biasa: ${says}`,
                  "aria-describedby":
                    sounds.usual.live === sounds.usual.draft ? undefined : "usual-note",
                })
                .class(
                  "flex h-control-field min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-md border border-input px-2 text-left hover:border-(--neutral-8) data-popup-open:border-primary",
                  isGone ? "text-warning" : "text-foreground",
                )
                .children(
                  isGone && Icon(h, "warning", "size-3.5"),
                  name,
                  Icon(h, "down", "size-3.5 text-faint"),
                )
            : trigger
                .attrs({
                  type: "button",
                  title: "Pilih suara",
                  "aria-label": `Suara ${bell.label}: ${says}`,
                })
                .class(
                  "absolute inset-y-0 right-0 flex max-w-46.5 cursor-pointer items-center gap-1.5 rounded-md pr-1.75 pl-2 hover:text-accent-text data-popup-open:text-accent-text",
                  isUsual ? "text-faint" : isGone ? "text-warning" : "text-muted-foreground",
                )
                .children(!isUsual && name, Icon(h, isGone ? "warning" : "note", "size-3.5")),
          popover.portal(h.div)?.children(
            popover.positioner(h.div).children(
              popover
                .popup(h.div)
                .attr("aria-label", "Pilih suara")
                .class("pop w-68 rounded-xl bg-popover p-1 text-popover-foreground shadow-raised")
                .children(
                  list,
                  h.div.class("-mx-1 my-1 h-px bg-border"),
                  model.problem !== null &&
                    h.p
                      .attr("role", "alert")
                      .class("px-2 py-1.5 font-medium text-pretty wrap-anywhere text-alarm")
                      .children(model.problem),
                  h.button
                    .ref(Option.at(last))
                    .attr("type", "button")
                    .class("flex w-full font-medium text-accent-text hover:bg-accent", line)
                    .on("click", MenuMessage.ClickedAdd())
                    .on("keydown", arrows(last, last), { preventDefault: true })
                    .children(Icon(h, "plus"), "Tambah suara…"),
                ),
            ),
          ),
        );
      },
    });
  },
}).pipe(Component.provide(AskSound.layer));
