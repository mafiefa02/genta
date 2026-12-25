import { dateOf, type LocalDate, showTime, Weekday } from "@genta/desktop/bells/localTime";
import { BellSound } from "@genta/desktop/bells/schedule";
import { Snapshot } from "@genta/desktop/screen/contract";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as HtmlCommand from "effect/ui/html/HtmlCommand";
import * as HtmlSubscription from "effect/ui/html/HtmlSubscription";

import { Ask, Failure, type Requests } from "./ask.ts";
import { aboutClash, aboutFailure, aboutNoDates } from "./complaints.ts";
import * as Dates from "./dates.ts";
import * as Editing from "./editing.ts";
import {
  AddButton,
  Button,
  EnterHint,
  fieldClass,
  Footer,
  Icon,
  type Note,
  RemoveButton,
  Title,
} from "./parts.ts";
import {
  begin,
  aboutList,
  daysIn,
  EditorStart,
  isListChanged,
  isOffer,
  Placed,
  save,
  Work,
  waitingBeside,
  workOf,
} from "./placed.ts";
import {
  aboutDraft,
  draftOf,
  hasNoBells,
  isWaiting,
  liveOf,
  notYet,
  partsOf,
  Plan,
  samePlan,
  waitingIn,
} from "./plan.ts";
import { SoundMenu } from "./SoundMenu.ts";
import { UndatedBells } from "./undated.ts";
import { DAY, quoted, shortDates } from "./words.ts";

const Field = Schema.Struct({ id: Schema.Int, field: Schema.Literals(["time", "name"]) });
type Field = typeof Field.Type;

const Ending = UiSchema.TaggedEnum({
  /** `before` is what was live, and `wasWaiting` whether Genta already had something to apply. */
  Applied: { days: Schema.Array(Weekday), before: Plan, wasWaiting: Schema.Boolean },
  Dropped: {},
  Left: {},
});

const EditorMessage = UiSchema.TaggedEnum({
  FocusedField: Field.fields,
  UpdatedField: { ...Field.fields, text: Schema.String },
  BlurredField: Field.fields,
  PressedTime: { id: Schema.Int },
  PressedTab: {},
  PressedEnter: Field.fields,
  FocusedStart: {},
  UpdatedStart: { text: Schema.String },
  LeftStart: {},
  PressedStart: {},
  PressedStartEnter: {},
  ClickedAnywhere: {},
  ToggledDay: { day: Weekday },
  TookSound: { id: Schema.Int, sound: BellSound },
  ClickedAdd: {},
  ClickedRemove: { id: Schema.Int },
  ClickedClear: {},
  ClickedRestore: {},
  ClickedTake: {},
  ClickedBack: {},
  ClickedCancel: {},
  ClickedApply: {},
  CompletedAsk: { failure: Schema.NullOr(Failure), ending: Schema.NullOr(Ending) },
  ChangedSnapshot: {},
});
type EditorMessage = typeof EditorMessage.Type;

const EditorEvents = UiSchema.TaggedEnum({
  Applied: { days: Schema.Array(Weekday) },
  /** What the user dropped, or `null` when there was no change. */
  Dropped: { work: Schema.NullOr(Work) },
  /** The user went back, and the change waits in the draft. */
  Left: { listing: Dates.Listing },
});

const EditorModel = Schema.Struct({
  ...Placed.fields,
  /** The text of the field for the start, while it has the focus. */
  start: Schema.NullOr(Schema.String),
  /** What the user typed for the start when it is no date. */
  mistypedStart: Schema.NullOr(Schema.String),
  /** The field with the focus, and the text in it, which may not be a time yet. */
  typing: Schema.NullOr(Schema.Struct({ ...Field.fields, text: Schema.String })),
  /** The bell that kept the list from going live, because it has no time. */
  needsTime: Schema.NullOr(Schema.Int),
  /** The user wanted to go back while the list had no weekday. */
  needsDay: Schema.Boolean,
  /** What Genta has done with the list. */
  ending: Schema.NullOr(Ending),
  failure: Schema.NullOr(Failure),
});
type EditorModel = typeof EditorModel.Type;

const EditorDef = Html.component({
  name: "Editor",
  props: Schema.Struct({
    snapshot: Snapshot,
    initial: EditorStart,
    /** The list without a day that the user left behind. */
    initialUndated: Schema.NullOr(UndatedBells),
    initialListing: Dates.Listing,
    /** Whether the calendar shows the editor, and gets the user back. */
    isInCalendar: Schema.Boolean,
  }),
  model: EditorModel,
  message: EditorMessage,
  events: EditorEvents,
});

const Panel = Html.ref("Panel", "section");
const TimeField = Html.ref("TimeField", "input");
const NameField = Html.ref("NameField", "input");
const RemoveBell = Html.ref("RemoveBell", "button");
const AddBell = Html.ref("AddBell", "button");
const StartField = Html.ref("StartField", "input");

const focus = (ref: typeof AddBell | typeof Panel) =>
  HtmlCommand.Focus.make({ ref }).pipe(Command.asNoop);

const enterField = ({ id, field }: Field) => {
  const ref = (field === "time" ? TimeField : NameField).at(id);
  return [
    HtmlCommand.Focus.make({ ref }).pipe(Command.asNoop),
    HtmlCommand.Select.make({ ref }).pipe(Command.asNoop),
  ];
};

const enterStart = [
  HtmlCommand.Focus.make({ ref: StartField }).pipe(Command.asNoop),
  HtmlCommand.Select.make({ ref: StartField }).pipe(Command.asNoop),
];

const ask = (requests: Requests, ending: typeof Ending.Type | null) =>
  Ask.make({ about: "schedule", requests }).pipe(
    Command.map((failure) => EditorMessage.CompletedAsk({ failure, ending })),
  );

const saveChange = (before: EditorModel, after: EditorModel) => {
  const requests = save(workOf(before), workOf(after));
  return requests.length === 0 ? [] : [ask(requests, null)];
};

const timeOf = ({ time }: Editing.Row) => (time === null ? "" : showTime(time));

const textOf = (row: Editing.Row, field: Field["field"]) => {
  return field === "name" ? row.name : (row.mistyped ?? timeOf(row));
};

const NOW = "sekarang";

const startText = ({ place, mistypedStart }: EditorModel, today: LocalDate) => {
  if (mistypedStart !== null) return mistypedStart;
  const startsOn = place._tag === "Week" ? place.startsOn : null;
  return startsOn === null ? NOW : shortDates({ from: startsOn, to: startsOn }, today);
};

/** Takes over the text of the field that the user leaves. */
const commit = (model: EditorModel): EditorModel => {
  const { editing, typing } = model;
  if (typing === null) return model;
  const { id, field, text } = typing;
  const next = (field === "time" ? Editing.setTime : Editing.setName)(editing, id, text);
  const isWritten = next.rows.some(
    (row) => row.id === model.needsTime && (row.time !== null || row.mistyped !== null),
  );
  return { ...model, editing: next, typing: null, needsTime: isWritten ? null : model.needsTime };
};

const commitStart = (model: EditorModel, today: LocalDate): EditorModel => {
  const { start, place } = model;
  if (start === null || place._tag !== "Week") return model;
  const read = Dates.parseStart(start, today);
  return "startsOn" in read
    ? { ...model, place: { ...place, startsOn: read.startsOn }, start: null, mistypedStart: null }
    : { ...model, start: null, mistypedStart: start.trim() };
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
  const { snapshot, isInCalendar } = $.props;
  const { ending } = $.model;
  if (ending === null) return $.model;
  if (ending._tag === "Left") return $.emit(EditorEvents.Left(workOf($.model)));
  if (ending._tag === "Dropped") {
    const { kept } = $.model;
    const work = workOf($.model);
    const isShown =
      Editing.sameWeek(snapshot.draft, kept.week) &&
      Dates.sameCalendar(snapshot.calendar.draft, Dates.split(kept.listing).calendar);
    // The calendar has its own list, so it does not wait for the news.
    return isInCalendar || isShown
      ? $.emit(EditorEvents.Dropped({ work: save(work, kept).length === 0 ? null : work }))
      : $.model;
  }
  const live = liveOf(snapshot);
  if (isWaiting(waitingIn(live, draftOf(snapshot)))) return $.model;
  return ending.wasWaiting || !samePlan(ending.before, live)
    ? $.emit(EditorEvents.Applied({ days: ending.days }))
    : $.model;
});

const todayIn = ({ snapshot }: typeof EditorDef.props.Type) => dateOf(snapshot.minute);

const update = EditorDef.update({
  FocusedField: ($, { id, field }) => {
    const row = $.model.editing.rows.find((each) => each.id === id);
    return $.evolve({ typing: row ? { id, field, text: textOf(row, field) } : null });
  },
  UpdatedField: ($, typing) =>
    $.evolve({ typing: { id: typing.id, field: typing.field, text: typing.text } }),
  // Sorting here would move a button away between the press and the release of a click on it.
  BlurredField: ($, { id, field }) => {
    const next = commit($.model);
    // Nothing waits for the time of a bell that the user leaves untouched.
    const isGivenUp =
      field === "time" && next.editing.rows.some((row) => row.id === id && Editing.isBlank(row));
    const needsTime = isGivenUp && next.needsTime === id ? null : next.needsTime;
    return $.set({ ...next, needsTime }).run(...saveChange($.model, next));
  },
  PressedTime: ($, { id }) => $.run(...enterField({ id, field: "time" })),
  PressedTab: ($) => {
    const next = commitAndSort($.model);
    return $.set(next).run(...saveChange($.model, next));
  },
  PressedEnter: ($, { id, field }) => {
    const next = commitAndSort($.model);
    const index = next.editing.rows.findIndex((row) => row.id === id);
    const row = next.editing.rows[index];
    if (row === undefined) return $.model;
    const saved = $.set(next).run(...saveChange($.model, next));
    if (row.mistyped !== null) return saved.run(...enterField({ id, field: "time" }));
    if (row.time === null) {
      return saved.evolve({ needsTime: id }).run(...enterField({ id, field: "time" }));
    }
    if (field === "time") return saved.run(...enterField({ id, field: "name" }));
    if (Editing.isBlank(row)) {
      return saved.evolve({ editing: Editing.remove(next.editing, id) }).run(focus(AddBell));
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
  FocusedStart: ($) => $.evolve({ start: startText($.model, todayIn($.props)) }),
  UpdatedStart: ($, { text }) => $.evolve({ start: text }),
  LeftStart: ($) => {
    const next = commitStart($.model, todayIn($.props));
    return $.set(next).run(...saveChange($.model, next));
  },
  PressedStart: ($) => $.run(...enterStart),
  PressedStartEnter: ($) => {
    const next = commitStart($.model, todayIn($.props));
    // The field still has the focus, and shows what Genta understood.
    const shown = { ...next, start: startText(next, todayIn($.props)) };
    return $.set(shown).run(...saveChange($.model, next), ...enterStart);
  },
  ClickedAnywhere: ($) => $.evolve({ editing: Editing.sortRows }),
  ToggledDay: ($, { day }) => {
    const editing = Editing.toggleDay($.model.editing, day);
    return $.evolve({ editing, needsDay: false }).run(
      ...saveChange($.model, { ...$.model, editing }),
    );
  },
  TookSound: ($, { id, sound }) => {
    const editing = Editing.setSound($.model.editing, id, sound);
    return $.evolve({ editing }).run(...saveChange($.model, { ...$.model, editing }));
  },
  ClickedAdd: add,
  ClickedRemove: ($, { id }) => {
    const { rows } = $.model.editing;
    const index = rows.findIndex((row) => row.id === id);
    const neighbor = rows[index + 1] ?? rows[index - 1];
    const editing = Editing.remove($.model.editing, id);
    return $.evolve({ editing }).run(
      ...saveChange($.model, { ...$.model, editing }),
      focus(neighbor ? RemoveBell.at(neighbor.id) : AddBell),
    );
  },
  ClickedClear: ($) => {
    const editing = Editing.clear($.model.editing);
    return $.evolve({ editing, needsTime: null }).run(
      ...saveChange($.model, { ...$.model, editing }),
    );
  },
  ClickedRestore: ($) => {
    const editing = Editing.restore($.model.editing);
    return $.evolve({ editing }).run(...saveChange($.model, { ...$.model, editing }));
  },
  ClickedTake: ($) => {
    const next = { ...$.model, isTaken: true };
    return $.set(next).run(...saveChange($.model, next), focus(Panel));
  },
  ClickedBack: ($) => {
    const { snapshot } = $.props;
    const next = commitStart(commit($.model), dateOf(snapshot.minute));
    const { editing, mistypedStart } = next;
    // Nothing but this view shows what is not finished, so it would be lost without a word.
    if (mistypedStart !== null) return $.set(next).run(...enterStart);
    const row = Editing.withoutTime(editing);
    if (row !== undefined) {
      return $.set({ ...next, needsTime: row.id }).run(
        ...enterField({ id: row.id, field: "time" }),
      );
    }
    if (Editing.undatedRows(editing).length > 0) return $.set({ ...next, needsDay: true });
    // An earlier save can have failed, so this compares with what Genta has.
    const held = {
      week: snapshot.draft,
      listing: Dates.listingOf(snapshot.calendar.draft, []),
      undated: null,
    };
    return $.set({ ...next, failure: null }).run(ask(save(held, workOf(next)), Ending.Left()));
  },
  ClickedCancel: ($) => {
    const requests = save(workOf($.model), $.model.kept);
    return $.evolve({ failure: null }).run(ask(requests, Ending.Dropped()));
  },
  ClickedApply: ($) => {
    const { editing, place, mistypedStart } = $.model;
    if (mistypedStart !== null) return $.run(...enterStart);
    const row = Editing.withoutTime(editing);
    if (row !== undefined) {
      return $.evolve({ needsTime: row.id }).run(...enterField({ id: row.id, field: "time" }));
    }
    const { snapshot } = $.props;
    const { week, listing } = workOf($.model);
    const { calendar } = Dates.split(listing);
    const [before, draft] = [liveOf(snapshot), draftOf(snapshot)];
    const requests: Requests = [
      ...(place._tag === "Week" || !Editing.sameWeek(week, draft.week)
        ? [{ _tag: "SaveDraft", week } as const]
        : []),
      ...(Dates.sameCalendar(calendar, draft.calendar)
        ? []
        : [{ _tag: "SaveCalendar", calendar } as const]),
      { _tag: "Publish" },
    ];
    const isLater = place._tag === "Week" && place.startsOn !== null;
    const wasWaiting = isWaiting(waitingIn(before, draft));
    return $.evolve({ failure: null }).run(
      ask(requests, Ending.Applied({ days: isLater ? [] : editing.days, before, wasWaiting })),
    );
  },
  CompletedAsk: ($, { failure, ending }) =>
    $.combine(
      (step) => step.evolve({ failure, ending: failure === null ? ending : null }),
      closeOnceShown,
    ),
  ChangedSnapshot: closeOnceShown,
});

const bellRow = EditorDef.fragment((h, model: EditorModel, row: Editing.Row, isWrong: boolean) => {
  const { typing } = model;
  const { id, name } = row;
  const isTyping = (which: Field["field"]) => typing?.id === id && typing.field === which;
  const input = (which: Field["field"], ref: typeof TimeField) =>
    h.input
      .ref(ref.at(id))
      .attr("autocomplete", "off")
      .value(typing && isTyping(which) ? typing.text : textOf(row, which))
      .on("focus", EditorMessage.FocusedField({ id, field: which }))
      .on("input", ({ value }) => EditorMessage.UpdatedField({ id, field: which, text: value }))
      .on("blur", EditorMessage.BlurredField({ id, field: which }))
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
          placeholder: "Jam",
          inputmode: "decimal",
          // The bar at the bottom quotes what it cannot read.
          maxlength: "20",
          "aria-label": `Jam ${name || "bel baru"}`,
          "aria-invalid": isWrong ? "true" : undefined,
          "aria-describedby": isWrong ? "editor-note" : undefined,
        })
        .class(fieldClass(isWrong), "text-center")
        // A first click selects the whole time, so typing replaces it. A second one moves the caret.
        .on("mousedown", () => (isTyping("time") ? undefined : EditorMessage.PressedTime({ id })), {
          preventDefault: true,
        }),
      h.div.class("relative grid").children(
        input("name", NameField)
          .attrs({ placeholder: "Nama bel", "aria-label": `Nama bel ${timeOf(row)}`.trim() })
          .class(fieldClass(false), "pl-2", row.sound === null ? "pr-8" : "pr-48"),
        SoundMenu(h, {
          key: String(id),
          props: {
            snapshot: h.props.snapshot,
            bell: { label: `${name || "bel baru"} ${timeOf(row)}`.trim(), sound: row.sound },
          },
          onEmit: { Took: ({ sound }) => EditorMessage.TookSound({ id, sound }) },
        }),
      ),
      RemoveButton(h)
        .ref(RemoveBell.at(id))
        .attr("aria-label", `Hapus ${name || "bel"} ${timeOf(row)}`.trim())
        .on("click", EditorMessage.ClickedRemove({ id }))
        .children(Icon(h, "cross", "size-3.5")),
    );
});

const startField = EditorDef.fragment((h, model: EditorModel) => {
  const isWrong = model.mistypedStart !== null;
  return h.label.class("flex items-center gap-2 text-muted-foreground").children(
    "mulai",
    h.input
      .ref(StartField)
      .attrs({
        autocomplete: "off",
        maxlength: "40",
        "aria-label": "Mulai berlaku",
        "aria-invalid": isWrong ? "true" : undefined,
        "aria-describedby": isWrong ? "editor-note" : undefined,
      })
      .class(fieldClass(isWrong), "w-25 px-2 text-foreground")
      .value(model.start ?? startText(model, todayIn(h.props)))
      .on("focus", EditorMessage.FocusedStart())
      .on("input", ({ value }) => EditorMessage.UpdatedStart({ text: value }))
      .on("blur", EditorMessage.LeftStart())
      .on("mousedown", () => (model.start === null ? EditorMessage.PressedStart() : undefined), {
        preventDefault: true,
      })
      .on("keydown", ({ key, composing }) =>
        key === "Enter" && !composing ? EditorMessage.PressedStartEnter() : undefined,
      ),
  );
});

/** Names the dates that the bells belong to. The usual week needs no name on the day view. */
const heading = EditorDef.fragment((h, { place, listing }: EditorModel) => {
  const back = EditorMessage.ClickedBack();
  const row = place._tag === "Row" && listing.rows.find(({ id }) => id === place.id);
  if (!row) {
    const name = place._tag === "Week" && place.isLater ? "Jadwal baru" : "Jadwal biasa";
    return h.props.isInCalendar ? Title(h, { name, detail: "", back }) : null;
  }
  const detail = row.dates === null ? "" : shortDates(row.dates, todayIn(h.props));
  const title = Title(h, { name: Dates.nameOf(row), detail, back });
  // With one date there is no line of weekdays below, and the title takes its place.
  return row.dates !== null && Dates.weekdaysIn(row.dates).length === 1
    ? h.div.class("mt-1.5 mb-3.5").children(title)
    : title;
});

const dayPicker = EditorDef.fragment((h, model: EditorModel) => {
  const { place, editing } = model;
  const days = daysIn(model);
  // One date leaves nothing to pick.
  if (days.length === 1) return null;
  // Without bells there is no old schedule that could stay for a while.
  const hasStart = place._tag === "Week" && !Editing.isEmpty(h.props.snapshot.live);
  return h.div.class("mt-1 flex h-13 shrink-0 items-center gap-2 pr-5 pl-7").children(
    h.span
      .id("editor-days")
      .class("whitespace-nowrap text-muted-foreground")
      .children("Berlaku pada"),
    h.div
      .attrs({ role: "group", "aria-labelledby": "editor-days" })
      .class("flex gap-1")
      .children(
        days.map((day) => {
          const isOn = editing.days.includes(day);
          return h.button
            .key(day)
            .attrs({ type: "button", "aria-pressed": `${isOn}`, "aria-label": DAY[day] })
            .class(
              "hit h-control cursor-pointer rounded-md text-sm",
              hasStart ? "w-8" : "w-8.5",
              isOn
                ? "bg-(--accent-5) font-semibold text-accent-text"
                : "text-muted-foreground inset-ring inset-ring-input hover:bg-accent",
            )
            .on("click", EditorMessage.ToggledDay({ day }))
            .children(DAY[day].slice(0, 3));
        }),
      ),
    hasStart && startField(h, model),
  );
});

/**
 * The list as if the user had left the field, so that the bar at the bottom answers every key. A
 * half-typed time is no mistake yet, but a mistake is over as soon as the text reads as a time.
 */
const settle = (model: EditorModel, today: LocalDate) => {
  const settled = commitStart(commit(model), today);
  const wasMistyped = (id: number) =>
    model.editing.rows.some((row) => row.id === id && row.mistyped !== null);
  const mistyped = settled.editing.rows.filter(
    (row) => row.mistyped !== null && wasMistyped(row.id),
  );
  const mistypedStart = model.mistypedStart === null ? null : settled.mistypedStart;
  return { settled, mistyped, mistypedStart };
};
type Settled = ReturnType<typeof settle>;

const askForTime = ({ name }: Editing.Row) =>
  name === "" ? "Isi jam bel ini." : `Isi jam untuk “${name}”.`;

/** Quotes the text, because the field can be out of sight in a long list. */
const aboutMistyped = (row: Editing.Row) => {
  const typed = row.mistyped?.trim() ?? "";
  if (typed === "") return askForTime(row);
  return Editing.isNoSuchTime(typed)
    ? `Jam “${typed}” tidak ada. Tulis dari 00.00 sampai 23.59.`
    : `Jam “${typed}” tidak terbaca. Tulis seperti 07.30.`;
};

const footer = EditorDef.fragment((h, model: EditorModel, settling: Settled) => {
  const { snapshot, isInCalendar } = h.props;
  const { settled, mistypedStart } = settling;
  const { editing, needsTime, place, isCopy } = settled;
  const [mistyped] = settling.mistyped;
  const late = editing.rows.find((row) => row.id === needsTime);
  const isFirst =
    place._tag === "Week" && hasNoBells(liveOf(snapshot)) && !Editing.hasBells(editing);
  const hasChanged = isListChanged(settled);
  const clash = Dates.clashOf(workOf(settled).listing.rows);
  const beside = waitingBeside(settled, snapshot);
  const offered =
    isOffer(settled) && Editing.hasBells(editing) && place._tag === "Row"
      ? settled.listing.rows.find(({ id }) => id === place.id)
      : undefined;
  // In the calendar, the list of dates has a button for what else waits.
  // The field shows "sekarang", and nothing about it says that it takes a date.
  const isAskingStart =
    model.start !== null &&
    settled.place._tag === "Week" &&
    (settled.mistypedStart !== null || settled.place.startsOn === null);
  const isWaitingAlone = !hasChanged && !isCopy && !isInCalendar && isWaiting(beside);
  const note = (): Note | null => {
    const start = mistypedStart && Dates.parseStart(mistypedStart, dateOf(snapshot.minute));
    if (mistypedStart !== null && start && "why" in start) {
      return { kind: "alert", words: aboutNoDates(mistypedStart, start.why) };
    }
    if (mistyped !== undefined) return { kind: "alert", words: aboutMistyped(mistyped) };
    if (late !== undefined) return { kind: "alert", words: askForTime(late) };
    if (model.failure !== null) return { kind: "alert", words: aboutFailure(model.failure) };
    if (clash !== null) {
      const names = [clash[0].name, clash[1].name] as const;
      return { kind: "alert", words: aboutClash(names, "Kembali, lalu ubah tanggalnya.") };
    }
    if (isAskingStart) return { kind: "quiet", words: "Tulis tanggal mulai, misalnya 1/2." };
    if (isFirst) return null;
    if (editing.days.length === 0) {
      return { kind: settled.needsDay ? "alert" : "plain", words: "Pilih hari untuk bel ini." };
    }
    if (isWaitingAlone) {
      return { kind: "plain", words: notYet(partsOf(beside, snapshot), aboutDraft(snapshot)) };
    }
    if (isCopy && !Editing.hasBells(editing)) {
      return { kind: "plain", words: "Tanpa bel, tanggal ini tetap libur." };
    }
    if (offered !== undefined) {
      const name = quoted(Dates.nameOf(offered));
      return { kind: "plain", words: `${name} masih libur. Bel ini salinan jadwal biasa.` };
    }
    if (!hasChanged) return { kind: "quiet", words: "Belum ada perubahan." };
    return { kind: "plain", words: aboutList(settled, snapshot) };
  };
  return Footer(h, {
    id: "editor-note",
    note: note(),
    buttons: [
      // It stands first, so nothing takes its place under a second click.
      offered !== undefined &&
        editing.days.length > 0 &&
        Button(h).key("take").on("click", EditorMessage.ClickedTake()).children("Pakai bel ini"),
      Button(h, "quiet").key("cancel").on("click", EditorMessage.ClickedCancel()).children("Batal"),
      Button(h, "primary")
        .key("apply")
        .disabled(
          isFirst || clash !== null || editing.days.length === 0 || !(hasChanged || isWaitingAlone),
        )
        .on("click", EditorMessage.ClickedApply())
        .children("Berlakukan"),
    ],
  });
});

export const Editor = EditorDef.make({
  init: ($) => {
    const { snapshot, initial, initialUndated: undated, initialListing: listing } = $.props;
    const placed = begin({ initial, snapshot, listing, undated });
    const model = {
      ...placed,
      start: null,
      mistypedStart: null,
      typing: null,
      needsTime: null,
      needsDay: false,
      ending: null,
      failure: null,
    };
    const isAdding = "add" in initial && initial.add;
    if (!isAdding && !(placed.isCopy && placed.editing.rows.length === 0)) {
      return $.set(model).run(focus(Panel));
    }
    const added = Editing.add(placed.editing);
    return $.set({ ...model, editing: added.editing }).run(
      ...enterField({ id: added.id, field: "time" }),
    );
  },
  update,
  onPropsChange: () => EditorMessage.ChangedSnapshot(),
  subscriptions: ({ model }) => [
    model.typing === null &&
      !Editing.isSorted(model.editing) &&
      HtmlSubscription.onDocument("click", EditorMessage.ClickedAnywhere()),
  ],
  view: (h, model) => {
    const { rows, cleared } = model.editing;
    const canClear = Editing.hasBells(model.editing);
    const settling = settle(model, todayIn(h.props));
    const isWrong = ({ id }: Editing.Row) =>
      settling.settled.needsTime === id || settling.mistyped.some((row) => row.id === id);
    return h.section
      .ref(Panel)
      .attrs({ "aria-label": "Ubah bel", tabindex: "-1" })
      .class("flex min-w-0 flex-1 flex-col outline-none")
      .children(
        heading(h, model),
        dayPicker(h, model),
        rows.length === 0
          ? h.p
              .class("flex-1 px-7 py-1 leading-control-row text-muted-foreground")
              .children("Tidak ada bel.")
          : h.ul
              .attr("aria-label", "Bel")
              .class("more-below min-h-0 flex-1 overflow-y-auto pt-1 pr-5 pb-0.5 pl-7")
              .children(rows.map((row) => bellRow(h, model, row, isWrong(row)))),
        h.div.class("mb-2 flex h-10 shrink-0 items-center gap-2 pr-5 pl-7").children(
          AddButton(h)
            .ref(AddBell)
            .on("click", EditorMessage.ClickedAdd())
            .children(Icon(h, "plus", "size-3.5"), "Tambah bel"),
          EnterHint(h),
          (canClear || cleared !== null) &&
            Button(h, "quiet")
              .class("-mr-2 ml-auto")
              .on("click", canClear ? EditorMessage.ClickedClear() : EditorMessage.ClickedRestore())
              .children(canClear ? "Hapus semua" : "Urungkan"),
        ),
        footer(h, model, settling),
      );
  },
});
