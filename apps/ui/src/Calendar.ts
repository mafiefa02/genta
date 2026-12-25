import { dateOf, type LocalDate, Weekday, weekdayOf } from "@genta/desktop/bells/localTime";
import { CalendarRowId } from "@genta/desktop/bells/schedule";
import { Snapshot } from "@genta/desktop/screen/contract";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as HtmlCommand from "effect/ui/html/HtmlCommand";

import { Ask, Failure, type Requests } from "./ask.ts";
import { BellList, BellRow, DayTabs, otherOf, PLACEHOLDER, SENTENCE } from "./bellList.ts";
import { aboutClash, aboutFailure, aboutNoDates } from "./complaints.ts";
import * as Dates from "./dates.ts";
import { Editor } from "./Editor.ts";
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
import { EditorStart, save, Work } from "./placed.ts";
import { UndatedBells } from "./undated.ts";
import {
  aboutDraft,
  aboutToday,
  draftOf,
  isWaiting,
  liveOf,
  notYet,
  partsOf,
  waitingIn,
} from "./plan.ts";
import { DAY, fullDate, listOf, quoted, shortDates, WEEKDAYS } from "./words.ts";

const Field = Schema.Struct({ id: CalendarRowId, field: Schema.Literals(["dates", "name"]) });
type Field = typeof Field.Type;

/** A week that the calendar shows: the usual one, a later one, or that of a row. */
const WeekOf = UiSchema.TaggedEnum({ Usual: {}, Later: {}, Row: { id: CalendarRowId } });
type WeekOf = typeof WeekOf.Type;

/** What stands in the place of the list of dates. */
const Open = UiSchema.TaggedEnum({
  Week: { of: WeekOf, day: Weekday },
  Bells: { initial: EditorStart },
});

const Removed = UiSchema.TaggedEnum({
  Row: { row: Dates.DateRow, index: Schema.Int },
  Later: { later: Dates.Listing.fields.later },
  /** What `Batal` took back, here or in the bells of a week. */
  Dropped: { work: Work, words: Schema.String },
});

const CalendarMessage = UiSchema.TaggedEnum({
  FocusedField: Field.fields,
  UpdatedField: { ...Field.fields, text: Schema.String },
  BlurredField: Field.fields,
  PressedDates: { id: CalendarRowId },
  PressedEnter: Field.fields,
  ClickedAdd: {},
  ClickedRemove: { id: CalendarRowId },
  ClickedRemoveLater: {},
  ClickedRestore: {},
  ClickedBells: { id: CalendarRowId },
  ClickedWeek: { of: WeekOf },
  ClickedDay: { day: Weekday },
  ClickedEdit: {},
  ClickedBack: {},
  AppliedEditor: {},
  DroppedEditor: { work: Schema.NullOr(Work) },
  LeftEditor: { listing: Dates.Listing },
  ClickedClose: {},
  ClickedCancel: {},
  ClickedApply: {},
  CompletedAsk: { failure: Schema.NullOr(Failure) },
  CompletedApply: { failure: Schema.NullOr(Failure) },
  CompletedCancel: { failure: Schema.NullOr(Failure) },
});

const CalendarModel = Schema.Struct({
  listing: Dates.Listing,
  /** The field with the focus, and the text in it, which may not be a date yet. */
  typing: Schema.NullOr(Schema.Struct({ ...Field.fields, text: Schema.String })),
  /** The row that kept the list from going live, because it has no dates. */
  needsDates: Schema.NullOr(CalendarRowId),
  removed: Schema.NullOr(Removed),
  open: Schema.NullOr(Open),
  /** The list is live, and the user has not changed it since. */
  isApplied: Schema.Boolean,

  failure: Schema.NullOr(Failure),
});
type CalendarModel = typeof CalendarModel.Type;

const CalendarEvents = UiSchema.TaggedEnum({ Closed: {} });

const CalendarDef = Html.component({
  name: "Calendar",
  props: Schema.Struct({
    snapshot: Snapshot,
    /** The rows that the user left behind before they were finished. */
    initialUnfinished: Schema.Array(Dates.DateRow),
    /** The bells without a weekday that the user left behind. Those of a row belong to the calendar. */
    initialUndated: Schema.NullOr(UndatedBells),
    /** Whether it opens with the later week, and closes when the user goes back. */
    startsWithLater: Schema.Boolean,
  }),
  model: CalendarModel,
  message: CalendarMessage,
  events: CalendarEvents,
});

const Panel = Html.ref("Panel", "section");
const DatesField = Html.ref("DatesField", "input");
const NameField = Html.ref("NameField", "input");
const BellsButton = Html.ref("BellsButton", "button");
const RemoveDates = Html.ref("RemoveDates", "button");
const AddDates = Html.ref("AddDates", "button");
const CloseButton = Html.ref("CloseButton", "button");

const focus = (ref: typeof AddDates | typeof Panel) =>
  HtmlCommand.Focus.make({ ref }).pipe(Command.asNoop);

const enterField = ({ id, field }: Field) => {
  const ref = (field === "dates" ? DatesField : NameField).at(id);
  return [
    HtmlCommand.Focus.make({ ref }).pipe(Command.asNoop),
    HtmlCommand.Select.make({ ref }).pipe(Command.asNoop),
  ];
};

const ask = (
  requests: Requests,
  toMessage: (answer: { readonly failure: Failure | null }) => typeof CalendarMessage.Type,
) =>
  Ask.make({ about: "schedule", requests }).pipe(Command.map((failure) => toMessage({ failure })));

const todayIn = ({ snapshot }: typeof CalendarDef.props.Type) => dateOf(snapshot.minute);

const textOf = (row: Dates.DateRow, field: Field["field"], today: LocalDate) => {
  if (field === "name") return row.name;
  return row.mistyped ?? (row.dates === null ? "" : shortDates(row.dates, today));
};

const HOW = "Tulis 21/1, atau 10-16/3 untuk beberapa hari.";

const LINE =
  "-mr-2 -ml-[10.5px] grid min-h-control-row grid-cols-[144px_minmax(0,1fr)_104px_28px] items-center gap-1.5";

/** Leads to the bells of a line. */
const BellsLink = <M>(h: Html.H<M>) =>
  h.button
    .attr("type", "button")
    .class(
      "press flex h-7 cursor-pointer items-center justify-between rounded-md pr-1 pl-2.5 text-sm font-medium hover:bg-accent",
    );

const askFor = ({ name }: Dates.DateRow) =>
  name === "" ? "Isi tanggalnya." : `Isi tanggal untuk “${name}”.`;

/** Takes over the text of the field that the user leaves. */
const commit = (model: CalendarModel, today: LocalDate): CalendarModel => {
  const { listing, typing, needsDates } = model;
  if (typing === null) return model;
  const { id, field, text } = typing;
  const next =
    field === "dates"
      ? Dates.setDates(listing, { id, typed: text, today })
      : Dates.setName(listing, id, text);
  const isWritten = next.rows.some(
    (row) => row.id === needsDates && (row.dates !== null || row.mistyped !== null),
  );
  return { ...model, listing: next, typing: null, needsDates: isWritten ? null : needsDates };
};

/** What the list needs before Genta can make it live. */
const problemsOf = ({ listing }: CalendarModel) => {
  const row = Dates.withoutDates(listing);
  return { row, clash: Dates.clashOf(listing.rows) };
};

/** The first row that was already no date, and still is none. A half-typed date is no mistake yet. */
const wrongIn = (model: CalendarModel, settled: CalendarModel) =>
  settled.listing.rows.find(
    (row) =>
      row.mistyped !== null &&
      model.listing.rows.some(({ id, mistyped }) => id === row.id && mistyped !== null),
  );

const saveListing = (before: Dates.Listing, after: Dates.Listing, { draft }: Snapshot) =>
  save(
    { week: draft, listing: before, undated: null },
    { week: draft, listing: after, undated: null },
  );

/** Moves to another list, and saves what of it is new. */
const change = (next: CalendarModel) =>
  CalendarDef.update(($) => {
    const requests = saveListing($.model.listing, next.listing, $.props.snapshot);
    if (requests.length === 0) return $.set(next);
    // To bring back a whole list would now undo this change too.
    const removed = next.removed?._tag === "Dropped" ? null : next.removed;
    return $.set({ ...next, removed, isApplied: false }).run(
      ask(requests, CalendarMessage.CompletedAsk),
    );
  });

/** Asks for the dates of the first row that has none, before anything leads away from the list. */
const askForDates = (id: CalendarRowId) =>
  CalendarDef.update(($) =>
    $.evolve({ needsDates: id }).run(...enterField({ id, field: "dates" })),
  );

/** The bells of a row that have no weekday. They go away and come back with the calendar. */
const undatedOf = ({ initialUndated }: typeof CalendarDef.props.Type) =>
  initialUndated === null || initialUndated.rowId === null ? null : initialUndated;

const addRow = CalendarDef.update(($) => {
  const { listing, id } = Dates.add($.model.listing, $.props.snapshot.minute);
  return $.evolve({ listing }).run(...enterField({ id, field: "dates" }));
});

/** The week, its weekdays, and its name. */
const weekOf = (of: WeekOf, { rows, later }: Dates.Listing, { draft, minute }: Snapshot) => {
  const today = dateOf(minute);
  const usual = { week: draft, days: WEEKDAYS, name: "Jadwal biasa", detail: "" };
  return WeekOf.match(of, {
    Usual: () => usual,
    Later: () =>
      later === null
        ? usual
        : {
            week: later.week,
            days: WEEKDAYS,
            name: "Jadwal baru",
            detail: `mulai ${fullDate(later.from, today)}`,
          },
    Row: ({ id }) => {
      const row = rows.find((each) => each.id === id);
      if (row === undefined || row.dates === null || row.bells === null) return usual;
      return {
        week: row.bells,
        days: Dates.weekdaysIn(row.dates),
        name: Dates.nameOf(row),
        detail: shortDates(row.dates, today),
      };
    },
  });
};

/** Shows a week, on the first of its days that has bells. */
const openWeek = (of: WeekOf) =>
  CalendarDef.update(($) => {
    const { snapshot } = $.props;
    const { week, days } = weekOf(of, $.model.listing, snapshot);
    const now = weekdayOf(dateOf(snapshot.minute));
    const day =
      [now, ...days].find((each) => days.includes(each) && week[each].length > 0) ?? days[0] ?? now;
    return $.evolve({ open: Open.Week({ of, day }) }).run(focus(Panel));
  });

const update = CalendarDef.update({
  FocusedField: ($, { id, field }) => {
    const row = $.model.listing.rows.find((each) => each.id === id);
    const text = row && textOf(row, field, todayIn($.props));
    return $.evolve({ typing: text === undefined ? null : { id, field, text } });
  },
  UpdatedField: ($, typing) =>
    $.evolve({ typing: { id: typing.id, field: typing.field, text: typing.text } }),
  BlurredField: ($, { id, field }) => {
    const next = commit($.model, todayIn($.props));
    // Nothing waits for the dates of a row that the user leaves untouched.
    const isGivenUp =
      field === "dates" && next.listing.rows.some((row) => row.id === id && Dates.isBlank(row));
    const needsDates = isGivenUp && next.needsDates === id ? null : next.needsDates;
    return $.combine(change({ ...next, needsDates }));
  },
  PressedDates: ($, { id }) => $.run(...enterField({ id, field: "dates" })),
  PressedEnter: ($, { id, field }) => {
    const next = commit($.model, todayIn($.props));
    const { listing } = next;
    const row = listing.rows.find((each) => each.id === id);
    if (row === undefined) return $.model;
    if (row.mistyped !== null) {
      return $.combine(change(next), (step) => step.run(...enterField({ id, field: "dates" })));
    }
    if (field === "dates" && Dates.isBlank(row)) {
      const rows = listing.rows.filter((each) => each.id !== id);
      return $.combine(change({ ...next, listing: { ...listing, rows } }), (step) =>
        step.run(focus(AddDates)),
      );
    }
    if (row.dates === null) return $.combine(change(next), askForDates(id));
    if (field === "dates") {
      return $.combine(change(next), (step) => step.run(...enterField({ id, field: "name" })));
    }
    const named = Dates.setName(listing, id, Dates.nameOf(row));
    return $.combine(change({ ...next, listing: named }), addRow);
  },
  ClickedAdd: addRow,
  ClickedRemove: ($, { id }) => {
    const { listing } = $.model;
    const index = listing.rows.findIndex((row) => row.id === id);
    const row = listing.rows[index];
    if (row === undefined) return $.model;
    const neighbor = listing.rows[index + 1] ?? listing.rows[index - 1];
    const next = {
      ...$.model,
      listing: { ...listing, rows: listing.rows.filter((each) => each.id !== id) },
      removed: Dates.isBlank(row) ? $.model.removed : Removed.Row({ row, index }),
    };
    return $.combine(change(next), (step) =>
      step.run(focus(neighbor ? RemoveDates.at(neighbor.id) : AddDates)),
    );
  },
  ClickedRemoveLater: ($) => {
    const { listing } = $.model;
    const removed = Removed.Later({ later: listing.later });
    return $.combine(
      change({ ...$.model, listing: { ...listing, later: null }, removed }),
      (step) => step.run(focus(AddDates)),
    );
  },
  ClickedRestore: ($) => {
    const { listing, removed } = $.model;
    if (removed === null) return $.model;
    if (removed._tag === "Dropped") {
      const { work } = removed;
      const before = { week: $.props.snapshot.draft, listing, undated: null };
      return $.evolve({ listing: work.listing, removed: null, isApplied: false }).run(
        ask(save(before, work), CalendarMessage.CompletedAsk),
        focus(Panel),
      );
    }
    const restored =
      removed._tag === "Row"
        ? { ...listing, rows: listing.rows.toSpliced(removed.index, 0, removed.row) }
        : { ...listing, later: removed.later };
    return $.combine(change({ ...$.model, listing: restored, removed: null }), (step) =>
      step.run(focus(removed._tag === "Row" ? BellsButton.at(removed.row.id) : AddDates)),
    );
  },
  ClickedBells: ($, { id }) => {
    const missing = Dates.withoutDates($.model.listing);
    if (missing !== undefined) return $.combine(askForDates(missing.id));
    const row = $.model.listing.rows.find((each) => each.id === id);
    if (row === undefined) return $.model;
    if (row.dates === null) return $.combine(askForDates(id));
    // A single date has one list of bells, so there is no day to pick before the edit.
    const isOneDay = Dates.weekdaysIn(row.dates).length === 1;
    if (row.bells !== null && !isOneDay) return $.combine(openWeek(WeekOf.Row({ id })));
    const initial = EditorStart.Row({ id, day: null, add: false });
    return $.evolve({ open: Open.Bells({ initial }) });
  },
  ClickedWeek: ($, { of }) => {
    const missing = Dates.withoutDates($.model.listing);
    return $.combine(missing === undefined ? openWeek(of) : askForDates(missing.id));
  },
  ClickedDay: ($, { day }) =>
    $.evolve({
      open: (open) => (open?._tag === "Week" ? Open.Week({ of: open.of, day }) : open),
    }),
  ClickedEdit: ($) => {
    const { open, listing } = $.model;
    if (open?._tag !== "Week") return $.model;
    const { of, day } = open;
    const add = weekOf(of, listing, $.props.snapshot).week[day].length === 0;
    const initial = WeekOf.match(of, {
      Usual: () => EditorStart.Usual({ day, add }),
      Later: () => EditorStart.Later({ day }),
      Row: ({ id }) => EditorStart.Row({ id, day, add }),
    });
    return $.evolve({ open: Open.Bells({ initial }) });
  },
  ClickedBack: ($) => {
    const { open } = $.model;
    if ($.props.startsWithLater) return $.emit(CalendarEvents.Closed());
    const isRow = open?._tag === "Week" && open.of._tag === "Row";
    return $.evolve({ open: null }).run(focus(isRow ? BellsButton.at(open.of.id) : Panel));
  },
  AppliedEditor: ($) => {
    const { draft } = $.props.snapshot.calendar;
    return $.evolve({
      open: null,
      listing: Dates.listingOf(draft, []),
      removed: null,
      isApplied: true,
      failure: null,
    }).run(focus(Panel));
  },
  LeftEditor: ($, { listing }) => {
    const { open, isApplied, listing: before } = $.model;
    const isSame = saveListing(before, listing, $.props.snapshot).length === 0;
    const row = open?._tag === "Bells" && open.initial._tag === "Row" ? open.initial.id : null;
    return $.evolve({
      open: null,
      listing,
      isApplied: isApplied && isSame,
      failure: null,
    }).run(focus(row === null ? Panel : BellsButton.at(row)));
  },
  DroppedEditor: ($, { work }) =>
    $.evolve({
      open: null,
      failure: null,
      removed: (last) =>
        work === null ? last : Removed.Dropped({ work, words: "Perubahan bel dibatalkan." }),
      isApplied: (last) => last && work === null,
    }).run(focus(Panel)),
  ClickedClose: ($) => $.emit(CalendarEvents.Closed()),
  ClickedCancel: ($) => {
    const { live } = $.props.snapshot.calendar;
    const forget = { _tag: "KeepLeftovers", dates: [] } as const;
    return $.evolve({ failure: null }).run(
      ask(
        [
          { _tag: "SaveCalendar", calendar: live },
          undatedOf($.props) === null ? forget : { ...forget, bells: null },
        ],
        CalendarMessage.CompletedCancel,
      ),
    );
  },
  ClickedApply: ($) => {
    const { row } = problemsOf($.model);
    if (row !== undefined) return $.combine(askForDates(row.id));
    const { calendar } = Dates.split($.model.listing);
    return $.evolve({ failure: null }).run(
      ask(
        [{ _tag: "SaveCalendar", calendar }, { _tag: "Publish" }],
        CalendarMessage.CompletedApply,
      ),
    );
  },
  CompletedAsk: ($, { failure }) => $.evolve({ failure }),
  CompletedApply: ($, { failure }) => {
    if (failure !== null) return $.evolve({ failure });
    const listing = Dates.listingOf(Dates.split($.model.listing).calendar, []);
    return $.evolve({ failure, listing, removed: null, isApplied: true }).run(focus(CloseButton));
  },
  CompletedCancel: ($, { failure }) => {
    if (failure !== null) return $.evolve({ failure });
    const { snapshot } = $.props;
    const { listing } = commit($.model, dateOf(snapshot.minute));
    const work = { week: snapshot.draft, listing, undated: undatedOf($.props) };
    return $.evolve({
      failure,
      listing: Dates.listingOf(snapshot.calendar.live, []),
      typing: null,
      needsDates: null,
      removed: Removed.Dropped({ work, words: "Perubahan kalender dibatalkan." }),
    }).run(focus(Panel));
  },
});

const dateRow = CalendarDef.fragment(
  (h, model: CalendarModel, row: Dates.DateRow, isWrong: boolean) => {
    const { typing } = model;
    const { id, bells } = row;
    // The other controls of the row follow the name while the user types it.
    const name = typing?.id === id && typing.field === "name" ? typing.text.trim() : row.name;
    const input = (field: Field["field"], ref: typeof DatesField) =>
      h.input
        .ref(ref.at(id))
        .attr("autocomplete", "off")
        .value(
          typing?.id === id && typing.field === field
            ? typing.text
            : textOf(row, field, todayIn(h.props)),
        )
        .on("focus", CalendarMessage.FocusedField({ id, field }))
        .on("input", ({ value }) => CalendarMessage.UpdatedField({ id, field, text: value }))
        .on("blur", CalendarMessage.BlurredField({ id, field }))
        .on("keydown", ({ key, composing }) =>
          key === "Enter" && !composing ? CalendarMessage.PressedEnter({ id, field }) : undefined,
        );
    const isTypingDates = typing?.id === id && typing.field === "dates";
    const has = bells === null ? "Tanpa bel" : "Bel khusus";
    return h.li
      .key(id)
      .class(LINE)
      .children(
        input("dates", DatesField)
          .attrs({
            placeholder: "21/1 atau 10-16/3",
            // The bar at the bottom quotes what it cannot read.
            maxlength: "40",
            "aria-label": `Tanggal ${name || "baru"}`,
            "aria-invalid": isWrong ? "true" : undefined,
            "aria-describedby": isWrong ? "calendar-note" : undefined,
          })
          .attr("title", textOf(row, "dates", todayIn(h.props)))
          .class(fieldClass(isWrong), "px-2")
          // A first click selects all of it, so typing replaces it. A second one moves the caret.
          .on(
            "mousedown",
            () => (isTypingDates ? undefined : CalendarMessage.PressedDates({ id })),
            {
              preventDefault: true,
            },
          ),
        input("name", NameField)
          .attr("title", name)
          .attrs({
            placeholder: "Nama, misalnya Cuti bersama",
            "aria-label": `Nama ${textOf(row, "dates", todayIn(h.props))}`.trim(),
          })
          .class(fieldClass(false), "px-2"),
        BellsLink(h)
          .ref(BellsButton.at(id))
          .class(bells === null && "text-muted-foreground")
          .attr("aria-label", `${has}: ${name || "tanggal baru"}`)
          .on("click", CalendarMessage.ClickedBells({ id }))
          .children(has, Icon(h, "forward", "size-3.5 text-faint")),
        RemoveButton(h)
          .ref(RemoveDates.at(id))
          .attr("aria-label", `Hapus ${name || "tanggal"}`)
          .on("click", CalendarMessage.ClickedRemove({ id }))
          .children(Icon(h, "cross", "size-3.5")),
      );
  },
);

/** What the user takes out of the live calendar, when nothing else waits beside it. */
const aboutRemoved = (listing: Dates.Listing, { calendar }: Snapshot) => {
  const kept = new Set(listing.rows.map(({ id }) => id));
  const names = calendar.live.rows.filter(({ id }) => !kept.has(id)).map(({ name }) => name);
  if (names.length > 2) return `${names.length} tanggal dihapus`;
  if (names.length > 0) return `${listOf(names.map(quoted))} dihapus`;
  return listing.later === null && calendar.live.later !== null ? "jadwal baru dibatalkan" : null;
};

/** What the list changes, together with what else waits. */
const aboutListing = (listing: Dates.Listing, snapshot: Snapshot) => {
  const edited = { ...draftOf(snapshot), calendar: Dates.split(listing).calendar };
  // A row without dates changes nothing that Genta knows, and waits all the same.
  const waiting = { ...waitingIn(liveOf(snapshot), edited), hasDates: true };
  const isAlone = waiting.days.length === 0 && !waiting.hasSound;
  const today = aboutToday(edited, snapshot);
  const removed = isAlone && today === null ? aboutRemoved(listing, snapshot) : null;
  return notYet(
    removed === null ? partsOf(waiting, snapshot) : [removed],
    today,
    removed === null ? "Bel hari ini tidak berubah." : "",
  );
};

const footer = CalendarDef.fragment((h, model: CalendarModel, settled: CalendarModel) => {
  const { snapshot } = h.props;
  const { listing, needsDates, isApplied, failure } = settled;
  const { calendar, unfinished } = Dates.split(listing);
  const isChanged =
    !isApplied && (unfinished.length > 0 || !Dates.sameCalendar(calendar, snapshot.calendar.live));
  const { clash } = problemsOf(settled);
  const wrong = wrongIn(model, settled);
  const asked = listing.rows.find(({ id }) => id === needsDates);
  const note = (): Note => {
    if (wrong !== undefined) {
      const typed = wrong.mistyped?.trim() ?? "";
      const why = Dates.parseDates(typed, todayIn(h.props));
      return {
        kind: "alert",
        words:
          typed === ""
            ? askFor(wrong)
            : aboutNoDates(typed, typeof why === "string" ? why : "unreadable"),
      };
    }
    if (asked !== undefined) return { kind: "alert", words: askFor(asked) };
    if (failure !== null) return { kind: "alert", words: aboutFailure(failure) };
    if (clash !== null) {
      return { kind: "alert", words: aboutClash([clash[0].name, clash[1].name]) };
    }
    if (settled.removed?._tag === "Dropped" && !isChanged) {
      return { kind: "quiet", words: settled.removed.words, isNews: true };
    }
    if (isApplied) return { kind: "quiet", words: "Sudah berlaku.", isNews: true };
    if (isChanged) return { kind: "plain", words: aboutListing(listing, snapshot) };
    const beside = waitingIn(liveOf(snapshot), draftOf(snapshot));
    if (isWaiting(beside)) {
      return { kind: "plain", words: notYet(partsOf(beside, snapshot), aboutDraft(snapshot)) };
    }
    return {
      kind: "quiet",
      words: listing.rows.some(Dates.isBlank) ? HOW : "Belum ada perubahan.",
    };
  };
  return Footer(h, {
    id: "calendar-note",
    note: note(),
    buttons: isChanged
      ? [
          Button(h, "quiet")
            .key("cancel")
            .on("click", CalendarMessage.ClickedCancel())
            .children("Batal"),
          Button(h, "primary")
            .key("apply")
            .disabled(clash !== null)
            .on("click", CalendarMessage.ClickedApply())
            .children("Berlakukan"),
        ]
      : [
          Button(h)
            .key("close")
            .ref(CloseButton)
            .on("click", CalendarMessage.ClickedClose())
            .children("Tutup"),
        ],
  });
});

const weekView = CalendarDef.fragment(
  (h, { listing }: CalendarModel, { of, day }: typeof Open.cases.Week.Type) => {
    const { snapshot } = h.props;
    const { week, days, name, detail } = weekOf(of, listing, snapshot);
    const bells = week[day];
    return [
      Title(h, { name, detail, back: CalendarMessage.ClickedBack() }),
      h.div.class("mt-1 flex h-13 shrink-0 items-center pr-5 pl-7").children(
        DayTabs(h, {
          picked: day,
          days,
          onPick: (picked) => CalendarMessage.ClickedDay({ day: picked }),
        }),
        Button(h).class("ml-auto").on("click", CalendarMessage.ClickedEdit()).children("Ubah"),
      ),
      bells.length > 0
        ? BellList(
            h,
            day,
            bells.map((bell) => BellRow(h, bell, null, otherOf(bell, snapshot.sounds))),
          )
        : h.div
            .class(PLACEHOLDER)
            .children(h.p.class(SENTENCE).children(`Tidak ada bel pada hari ${DAY[day]}.`)),
    ];
  },
);

const list = CalendarDef.fragment((h, model: CalendarModel) => {
  const { listing, removed, isApplied } = model;
  const settled = commit(model, todayIn(h.props));
  const wrong = wrongIn(model, settled);
  const { later } = listing;
  return [
    h.div
      .class("mt-1 flex h-13 shrink-0 items-center pr-5 pl-7")
      .children(h.h2.class("font-semibold").children("Kalender")),
    h.ul
      .attr("aria-label", "Tanggal")
      .class("more-below min-h-0 flex-1 overflow-y-auto pt-1 pr-5 pb-1 pl-7")
      .children(
        listing.rows.map((row) =>
          dateRow(h, model, row, settled.needsDates === row.id || wrong?.id === row.id),
        ),
        later !== null &&
          h.li
            .key("later")
            .class(LINE)
            .children(
              h.span
                .class("pl-2.25")
                .children(
                  `Mulai ${shortDates({ from: later.from, to: later.from }, todayIn(h.props))}`,
                ),
              h.span.class("pl-2.25").children("Jadwal baru"),
              BellsLink(h)
                .attr("aria-label", "Lihat bel jadwal baru")
                .on("click", CalendarMessage.ClickedWeek({ of: WeekOf.Later() }))
                .children("Lihat bel", Icon(h, "forward", "size-3.5 text-faint")),
              RemoveButton(h)
                .attr("aria-label", "Batalkan jadwal baru")
                .on("click", CalendarMessage.ClickedRemoveLater())
                .children(Icon(h, "cross", "size-3.5")),
            ),
        h.li
          .key("usual")
          .class(LINE, "text-muted-foreground")
          .children(
            h.span.class("pl-2.25").children("Hari lainnya"),
            h.span.class("pl-2.25").children("Jadwal biasa"),
            BellsLink(h)
              .attr("aria-label", "Lihat bel jadwal biasa")
              .on("click", CalendarMessage.ClickedWeek({ of: WeekOf.Usual() }))
              .children("Lihat bel", Icon(h, "forward", "size-3.5 text-faint")),
          ),
      ),
    h.div.class("mb-2 flex h-10 shrink-0 items-center gap-2 pr-5 pl-7").children(
      AddButton(h)
        .ref(AddDates)
        .on("click", CalendarMessage.ClickedAdd())
        .children(Icon(h, "plus", "size-3.5"), "Tambah tanggal"),
      EnterHint(h),
      removed !== null &&
        !isApplied &&
        Button(h, "quiet")
          .class("-mr-2 ml-auto")
          .on("click", CalendarMessage.ClickedRestore())
          .children("Urungkan"),
    ),
    footer(h, model, settled),
  ];
});

/** The special dates, one below the other, and the weeks that ring on them. */
export const CalendarPanel = CalendarDef.make({
  init: ($) => {
    const { snapshot, initialUnfinished, startsWithLater } = $.props;
    const listing = Dates.listingOf(snapshot.calendar.draft, initialUnfinished);
    const model = {
      listing,
      typing: null,
      needsDates: null,
      removed: null,
      open:
        startsWithLater && listing.later !== null
          ? Open.Week({ of: WeekOf.Later(), day: weekdayOf(listing.later.from) })
          : null,
      isApplied: false,

      failure: null,
    };
    if (listing.rows.length > 0 || listing.later !== null) return $.set(model).run(focus(Panel));
    const added = Dates.add(listing, snapshot.minute);
    return $.set({ ...model, listing: added.listing }).run(
      ...enterField({ id: added.id, field: "dates" }),
    );
  },
  update,

  view: (h, model) => {
    const { open, listing } = model;
    if (open?._tag === "Bells") {
      return Editor(h, {
        key: "bells",
        props: {
          snapshot: h.props.snapshot,
          initial: open.initial,
          initialUndated: null,
          initialListing: listing,
          isInCalendar: true,
        },
        onEmit: {
          Applied: () => CalendarMessage.AppliedEditor(),
          Dropped: ({ work }) => CalendarMessage.DroppedEditor({ work }),
          Left: ({ listing: next }) => CalendarMessage.LeftEditor({ listing: next }),
        },
      });
    }
    return h.section
      .ref(Panel)
      .attrs({ "aria-label": "Kalender", tabindex: "-1" })
      .class("flex min-w-0 flex-1 flex-col outline-none")
      .children(open === null ? list(h, model) : weekView(h, model, open));
  },
});
