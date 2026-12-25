import { Weekday } from "@genta/desktop/bells/localTime";
import { Week } from "@genta/desktop/bells/schedule";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as HtmlCommand from "effect/ui/html/HtmlCommand";
import * as HtmlSubscription from "effect/ui/html/HtmlSubscription";

import { Ask, Failure } from "./ask.ts";
import { aboutFailure } from "./complaints.ts";
import * as Editing from "./editing.ts";
import { Alert, Button, Footer, Icon } from "./parts.ts";
import { DAY, showTime, WEEKDAYS } from "./words.ts";

const Field = Schema.Struct({ id: Schema.Int, field: Schema.Literals(["time", "name"]) });
type Field = typeof Field.Type;

const Ending = UiSchema.TaggedEnum({
  Applied: { week: Week, days: Schema.Array(Weekday) },
  Dropped: {},
});

const EditorMessage = UiSchema.TaggedEnum({
  FocusedField: Field.fields,
  UpdatedField: { ...Field.fields, text: Schema.String },
  BlurredField: {},
  PressedTime: { id: Schema.Int },
  PressedTab: {},
  PressedEnter: Field.fields,
  ClickedAnywhere: {},
  ToggledDay: { day: Weekday },
  ClickedAdd: {},
  ClickedRemove: { id: Schema.Int },
  ClickedClear: {},
  ClickedRestore: {},
  ClickedCancel: {},
  ClickedApply: {},
  CompletedAsk: { failure: Schema.NullOr(Failure), ending: Schema.NullOr(Ending) },
  ChangedWeeks: {},
});
type EditorMessage = typeof EditorMessage.Type;

const EditorEvents = UiSchema.TaggedEnum({ Applied: { days: Schema.Array(Weekday) }, Dropped: {} });

const EditorModel = Schema.Struct({
  editing: Editing.Editing,
  /** The field with the focus, and the text in it, which may not be a time yet. */
  typing: Schema.NullOr(Schema.Struct({ ...Field.fields, text: Schema.String })),
  /** The bell that kept the list from going live, because it has no time. */
  needsTime: Schema.NullOr(Schema.Int),
  /** What Genta has done with the list. */
  ending: Schema.NullOr(Ending),
  failure: Schema.NullOr(Failure),
});
type EditorModel = typeof EditorModel.Type;

const EditorDef = Html.component({
  name: "Editor",
  props: Schema.Struct({
    live: Week,
    draft: Week,
    /** `null` goes on with the saved draft. */
    initialDay: Schema.NullOr(Weekday),
    initialAdd: Schema.Boolean,
  }),
  model: EditorModel,
  message: EditorMessage,
  events: EditorEvents,
});

const Panel = Html.ref("Panel", "section");
const TimeField = Html.ref("TimeField", "input");
const NameField = Html.ref("NameField", "input");
const RemoveButton = Html.ref("RemoveButton", "button");
const AddButton = Html.ref("AddButton", "button");

const focus = (ref: typeof AddButton | typeof Panel) =>
  HtmlCommand.Focus.make({ ref }).pipe(Command.asNoop);

const enterField = ({ id, field }: Field) => {
  const ref = (field === "time" ? TimeField : NameField).at(id);
  return [
    HtmlCommand.Focus.make({ ref }).pipe(Command.asNoop),
    HtmlCommand.Select.make({ ref }).pipe(Command.asNoop),
  ];
};

type Requests = Parameters<typeof Ask.make>[0]["requests"];

const ask = (requests: Requests, ending: typeof Ending.Type | null) =>
  Ask.make({ about: "schedule", requests }).pipe(
    Command.map((failure) => EditorMessage.CompletedAsk({ failure, ending })),
  );

/** Saves a finished change. Without a day there is no place for the bells in the week. */
const save = (before: Editing.Editing, after: Editing.Editing) => {
  const week = Editing.weekOf(after);
  return after.days.length === 0 || Editing.sameWeek(Editing.weekOf(before), week)
    ? []
    : [ask([{ _tag: "SaveDraft", week }], null)];
};

const textOf = (row: Editing.Row, field: Field["field"]) => {
  if (field === "name") return row.name;
  return row.time === null ? "" : showTime(row.time);
};

/** Takes over the text of the field that the user leaves. */
const commit = (model: EditorModel): EditorModel => {
  const { editing, typing } = model;
  if (typing === null) return model;
  const { id, field, text } = typing;
  const next = (field === "time" ? Editing.setTime : Editing.setName)(editing, id, text);
  const hasTime = next.rows.some((row) => row.id === model.needsTime && row.time !== null);
  return { ...model, editing: next, typing: null, needsTime: hasTime ? null : model.needsTime };
};

const commitAndSort = (model: EditorModel): EditorModel => {
  const next = commit(model);
  return { ...next, editing: Editing.sortRows(next.editing) };
};

const add = EditorDef.update(($) => {
  const { editing, id } = Editing.add($.model.editing);
  return $.evolve({ editing }).run(...enterField({ id, field: "time" }));
});

// The answer can come before the update that shows the change, and the old bells would flash.
const closeOnceShown = EditorDef.update(($) => {
  const { live, draft } = $.props;
  const { ending } = $.model;
  if (ending === null || !Editing.sameWeek(live, draft)) return $.model;
  if (ending._tag === "Dropped") return $.emit(EditorEvents.Dropped());
  return Editing.sameWeek(live, ending.week)
    ? $.emit(EditorEvents.Applied({ days: ending.days }))
    : $.model;
});

const update = EditorDef.update({
  FocusedField: ($, { id, field }) => {
    const row = $.model.editing.rows.find((each) => each.id === id);
    return $.evolve({ typing: row ? { id, field, text: textOf(row, field) } : null });
  },
  UpdatedField: ($, typing) =>
    $.evolve({ typing: { id: typing.id, field: typing.field, text: typing.text } }),
  // Sorting here would move a button away between the press and the release of a click on it.
  BlurredField: ($) => {
    const next = commit($.model);
    return $.set(next).run(...save($.model.editing, next.editing));
  },
  PressedTime: ($, { id }) => $.run(...enterField({ id, field: "time" })),
  PressedTab: ($) => {
    const next = commitAndSort($.model);
    return $.set(next).run(...save($.model.editing, next.editing));
  },
  PressedEnter: ($, { id, field }) => {
    const next = commitAndSort($.model);
    const index = next.editing.rows.findIndex((row) => row.id === id);
    const row = next.editing.rows[index];
    if (row === undefined) return $.model;
    const saved = $.set(next).run(...save($.model.editing, next.editing));
    if (row.time === null) return saved.run(...enterField({ id, field: "time" }));
    if (field === "time") return saved.run(...enterField({ id, field: "name" }));
    if (Editing.isBlank(row)) {
      return saved.evolve({ editing: Editing.remove(next.editing, id) }).run(focus(AddButton));
    }
    const following = next.editing.rows[index + 1];
    if (following !== undefined) {
      return saved.run(...enterField({ id: following.id, field: "time" }));
    }
    const added = Editing.add(next.editing);
    return saved
      .evolve({ editing: added.editing })
      .run(...enterField({ id: added.id, field: "time" }));
  },
  ClickedAnywhere: ($) => $.evolve({ editing: Editing.sortRows }),
  ToggledDay: ($, { day }) => {
    const editing = Editing.toggleDay($.model.editing, day);
    return $.evolve({ editing }).run(...save($.model.editing, editing));
  },
  ClickedAdd: add,
  ClickedRemove: ($, { id }) => {
    const { rows } = $.model.editing;
    const index = rows.findIndex((row) => row.id === id);
    const neighbor = rows[index + 1] ?? rows[index - 1];
    const editing = Editing.remove($.model.editing, id);
    return $.evolve({ editing }).run(
      ...save($.model.editing, editing),
      focus(neighbor ? RemoveButton.at(neighbor.id) : AddButton),
    );
  },
  ClickedClear: ($) => {
    const editing = Editing.clear($.model.editing);
    return $.evolve({ editing, needsTime: null }).run(...save($.model.editing, editing));
  },
  ClickedRestore: ($) => {
    const editing = Editing.restore($.model.editing);
    return $.evolve({ editing }).run(...save($.model.editing, editing));
  },
  ClickedCancel: ($) =>
    $.evolve({ failure: null }).run(ask([{ _tag: "DiscardDraft" }], Ending.Dropped())),
  ClickedApply: ($) => {
    const row = Editing.withoutTime($.model.editing);
    if (row !== undefined) {
      return $.evolve({ needsTime: row.id }).run(...enterField({ id: row.id, field: "time" }));
    }
    const { days } = $.model.editing;
    const week = Editing.weekOf($.model.editing);
    return $.evolve({ failure: null }).run(
      ask([{ _tag: "SaveDraft", week }, { _tag: "Publish" }], Ending.Applied({ week, days })),
    );
  },
  CompletedAsk: ($, { failure, ending }) =>
    $.combine(
      (step) => step.evolve({ failure, ending: failure === null ? ending : null }),
      closeOnceShown,
    ),
  ChangedWeeks: closeOnceShown,
});

const field =
  "h-control-field min-w-0 scroll-m-1.5 rounded-md border bg-transparent text-ellipsis placeholder:text-faint";

const bellRow = EditorDef.fragment((h, model: EditorModel, row: Editing.Row) => {
  const { typing } = model;
  const { id, name } = row;
  const isTyping = (which: Field["field"]) => typing?.id === id && typing.field === which;
  const needsTime = model.needsTime === id;
  const input = (which: Field["field"], ref: typeof TimeField) =>
    h.input
      .ref(ref.at(id))
      .attr("autocomplete", "off")
      .value(typing && isTyping(which) ? typing.text : textOf(row, which))
      .on("focus", EditorMessage.FocusedField({ id, field: which }))
      .on("input", ({ value }) => EditorMessage.UpdatedField({ id, field: which, text: value }))
      .on("blur", EditorMessage.BlurredField())
      .on("keydown", ({ key, composing }) => {
        if (key === "Tab") return EditorMessage.PressedTab();
        return key === "Enter" && !composing
          ? EditorMessage.PressedEnter({ id, field: which })
          : undefined;
      });
  return h.li
    .key(String(id))
    .class(
      "-mr-2 -ml-[10.5px] grid min-h-control-row grid-cols-[58px_minmax(0,1fr)_28px] items-center gap-1.5",
    )
    .children(
      input("time", TimeField)
        .attrs({
          placeholder: "07.00",
          inputmode: "decimal",
          "aria-label": `Jam ${name || "bel baru"}`,
          "aria-invalid": needsTime ? "true" : undefined,
          "aria-describedby": needsTime ? "editor-note" : undefined,
        })
        .class(
          field,
          "text-center",
          needsTime ? "border-alarm" : "border-input hover:border-(--neutral-8)",
          Editing.isBlank(row) && !isTyping("time") && "text-faint",
        )
        // A first click selects the whole time, so typing replaces it. A second one moves the caret.
        .on("mousedown", () => (isTyping("time") ? undefined : EditorMessage.PressedTime({ id })), {
          preventDefault: true,
        }),
      input("name", NameField)
        .attrs({ placeholder: "Nama bel", "aria-label": `Nama bel ${textOf(row, "time")}`.trim() })
        .class(
          field,
          "border-transparent px-2 placeholder-shown:border-input hover:border-(--neutral-8) focus:border-input",
        ),
      h.button
        .ref(RemoveButton.at(id))
        .attrs({
          type: "button",
          "aria-label": `Hapus ${name || "bel"} ${textOf(row, "time")}`.trim(),
        })
        .class(
          "hit grid size-7 cursor-pointer place-items-center rounded-md text-faint hover:bg-accent hover:text-foreground",
        )
        .on("click", EditorMessage.ClickedRemove({ id }))
        .children(Icon(h, "cross", "size-3.5")),
    );
});

const dayPicker = EditorDef.fragment((h, days: ReadonlyArray<Weekday>) =>
  h.div.class("mt-1 flex h-13 shrink-0 items-center gap-3 pr-5 pl-7").children(
    h.span.id("editor-days").class("text-muted-foreground").children("Berlaku pada"),
    h.div
      .attrs({ role: "group", "aria-labelledby": "editor-days" })
      .class("flex gap-1")
      .children(
        WEEKDAYS.map((day) => {
          const isOn = days.includes(day);
          return h.button
            .key(day)
            .attrs({ type: "button", "aria-pressed": `${isOn}`, "aria-label": DAY[day] })
            .class(
              "hit h-control w-8.5 cursor-pointer rounded-md text-sm",
              isOn
                ? "bg-(--accent-5) font-semibold text-accent-text"
                : "text-muted-foreground inset-ring inset-ring-input hover:bg-accent",
            )
            .on("click", EditorMessage.ToggledDay({ day }))
            .children(DAY[day].slice(0, 3));
        }),
      ),
  ),
);

const footer = EditorDef.fragment((h, model: EditorModel) => {
  const { editing } = model;
  const late = editing.rows.find((row) => row.id === model.needsTime);
  const isFirst = WEEKDAYS.every((day) => h.props.live[day].length === 0);
  const isEmpty = isFirst && !Editing.hasBells(editing);
  const note = () => {
    if (late !== undefined) return Alert(h).children(`Isi jam untuk “${late.name}”.`);
    if (model.failure !== null) return Alert(h).children(aboutFailure(model.failure));
    if (isEmpty) return null;
    if (editing.days.length === 0) return h.p("Pilih hari untuk bel ini.");
    return h.p
      .class("text-muted-foreground")
      .children(isFirst ? "Belum berlaku." : "Belum berlaku. Bel hari ini tidak berubah.");
  };
  return Footer(h, {
    note: h.div.id("editor-note").children(note()),
    buttons: [
      Button(h, "quiet").on("click", EditorMessage.ClickedCancel()).children("Batal"),
      Button(h, "primary")
        .disabled(isEmpty || editing.days.length === 0)
        .on("click", EditorMessage.ClickedApply())
        .children("Berlakukan"),
    ],
  });
});

export const Editor = EditorDef.make({
  init: ($) => {
    const { live, draft, initialDay, initialAdd } = $.props;
    const editing =
      initialDay === null ? Editing.resume(live, draft) : Editing.start(live, initialDay);
    const model = { editing, typing: null, needsTime: null, ending: null, failure: null };
    if (!initialAdd) return $.set(model).run(focus(Panel));
    const added = Editing.add(editing);
    return $.set({ ...model, editing: added.editing }).run(
      ...enterField({ id: added.id, field: "time" }),
    );
  },
  update,
  onPropsChange: () => EditorMessage.ChangedWeeks(),
  subscriptions: ({ model }) => [
    model.typing === null &&
      !Editing.isSorted(model.editing) &&
      HtmlSubscription.onDocument("click", EditorMessage.ClickedAnywhere()),
  ],
  view: (h, model) => {
    const { rows, cleared } = model.editing;
    const canClear = Editing.hasBells(model.editing);
    return h.section
      .ref(Panel)
      .attrs({ "aria-label": "Ubah bel", tabindex: "-1" })
      .class("flex min-w-0 flex-1 flex-col outline-none")
      .children(
        dayPicker(h, model.editing.days),
        rows.length === 0
          ? h.p
              .class("flex-1 px-7 py-1 leading-control-row text-muted-foreground")
              .children("Tidak ada bel.")
          : h.ul
              .attr("aria-label", "Bel")
              .class("min-h-0 flex-1 overflow-y-auto pt-1 pr-5 pb-1 pl-7")
              .children(rows.map((row) => bellRow(h, model, row))),
        h.div.class("mb-2 flex h-10 shrink-0 items-center gap-2 pr-5 pl-7").children(
          h.button
            .ref(AddButton)
            .attr("type", "button")
            .class(
              "hit inline-flex h-control cursor-pointer items-center gap-1.25 font-medium text-accent-text underline-offset-3 hover:underline",
            )
            .on("click", EditorMessage.ClickedAdd())
            .children(Icon(h, "plus", "size-3.5"), "Tambah bel"),
          h.kbd.class("font-sans text-xs text-faint").attr("aria-hidden", "true").children("Enter"),
          (canClear || cleared !== null) &&
            Button(h, "quiet")
              .class("-mr-2 ml-auto")
              .on("click", canClear ? EditorMessage.ClickedClear() : EditorMessage.ClickedRestore())
              .children(canClear ? "Hapus semua" : "Urungkan"),
        ),
        footer(h, model),
      );
  },
});
