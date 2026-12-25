import type * as View from "effect/ui/View";
import type * as Html from "effect/ui/html/Html";

// Lucide icons (ISC license).
const PATHS = {
  back: "m15 18-6-6 6-6",
  bell: "M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a2 2 0 0 0 3.4 0",
  check: "M20 6 9 17l-5-5",
  cross: "M18 6 6 18M6 6l12 12",
  down: "m6 9 6 6 6-6",
  forward: "m9 18 6-6-6-6",
  note: "M9 18V5l12-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0M21 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0",
  play: "M7 4.5v15l12-7.5z",
  plus: "M5 12h14M12 5v14",
  soundOn: "M11 5 6 9H2v6h4l5 4zM15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14",
  soundOff: "M11 5 6 9H2v6h4l5 4zM22 9l-6 6M16 9l6 6",
  stop: "M8 6h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z",
  warning: "m21.7 18-8-14a2 2 0 0 0-3.5 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3M12 9v4M12 17h.01",
} as const;

export const Icon = <M>(h: Html.H<M>, name: keyof typeof PATHS, size = "size-4") =>
  h.svg
    .class("block shrink-0", size)
    .attrs({
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "1.75",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    })
    .children(h.path.attr("d", PATHS[name]));

const KIND = {
  plain: "inset-ring inset-ring-border bg-secondary hover:bg-accent disabled:text-faint",
  quiet: "text-muted-foreground hover:bg-accent hover:text-foreground",
  primary:
    "bg-primary text-primary-foreground hover:bg-primary-hover disabled:bg-accent disabled:text-faint",
};

const SIZE = {
  usual: "h-control-lg px-3",
  big: "h-10 px-4.5 text-lg",
};

export const Button = <M>(
  h: Html.H<M>,
  kind: keyof typeof KIND = "plain",
  size: keyof typeof SIZE = "usual",
) =>
  h.button
    .attr("type", "button")
    .class(
      "press hit inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.75 rounded-md font-medium whitespace-nowrap disabled:pointer-events-none",
      SIZE[size],
      KIND[kind],
    );

/** The button below a list that adds a line to it. */
export const AddButton = <M>(h: Html.H<M>) =>
  h.button
    .attr("type", "button")
    .class(
      "hit inline-flex h-control cursor-pointer items-center gap-1.25 font-medium text-accent-text underline-offset-3 hover:underline",
    );

/** Tells that the Enter key adds the next line too. */
export const EnterHint = <M>(h: Html.H<M>) =>
  h.kbd
    .class("font-sans text-xs text-muted-foreground")
    .attr("aria-hidden", "true")
    .children("Enter");

/** The cross at the end of a line. */
export const RemoveButton = <M>(h: Html.H<M>) =>
  h.button
    .attr("type", "button")
    .class(
      "hit grid size-7 cursor-pointer place-items-center rounded-md text-faint hover:bg-accent hover:text-foreground",
    );

const FIELD =
  "h-control-field min-w-0 scroll-m-1.5 rounded-md border bg-transparent text-ellipsis placeholder:text-muted-foreground";

/** The look of a text field in a list. */
export const fieldClass = (isWrong: boolean) =>
  `${FIELD} ${isWrong ? "border-alarm" : "border-input hover:border-(--neutral-8)"}`;

/** A sentence about something that went wrong. */
export const Alert = <M>(h: Html.H<M>) =>
  h.p.attr("role", "alert").class("font-medium text-pretty wrap-anywhere text-alarm");

/** The sentence of the bar at the bottom. */
export type Note = {
  readonly kind: "alert" | "quiet" | "plain";
  readonly words: string;
  /** Whether it answers a click, so that a screen reader says it at once. */
  readonly isNews?: boolean;
};

const Sentence = <M>(h: Html.H<M>, { kind, words, isNews = false }: Note) => {
  if (kind === "alert") return Alert(h).children(words);
  return h.p
    .attr("role", isNews ? "status" : undefined)
    .class("text-pretty wrap-anywhere", kind === "quiet" && "text-muted-foreground")
    .children(words);
};

/** In `em`. A line rarely ends at the edge, so this is a little more than half. */
const HALF_A_LETTER = { alert: 0.29, quiet: 0.26, plain: 0.26 };

/** The bar at the bottom: one sentence, then the buttons that answer it. */
export const Footer = <M, C extends View.Children<M>>(
  h: Html.H<M>,
  options: { readonly id?: string; readonly note: Note | null; readonly buttons: C },
) => {
  const { id, note, buttons } = options;
  return h.footer
    .class(
      "flex min-h-14 shrink-0 flex-wrap items-center gap-2 border-t border-border py-2 pr-5 pl-7",
    )
    .children(
      h.div
        .attr("id", id)
        .class("min-w-0 flex-1")
        // Asks for the width of two lines. With less beside the buttons, the sentence goes above them.
        .style({
          flexBasis: `${note === null ? 0 : note.words.length * HALF_A_LETTER[note.kind]}em`,
        })
        .children(note && Sentence(h, note)),
      h.div.class("ml-auto flex gap-2").children(buttons),
    );
};

type TitleOptions<M> = {
  readonly name: string;
  readonly detail: string;
  /** The way back to the list of dates, where there is one. */
  readonly back: M | null;
};

/** The line above a list of bells that belongs to some dates only. */
export const Title = <M>(h: Html.H<M>, { name, detail, back }: TitleOptions<M>) =>
  h.div
    .class("-mb-2 flex min-h-10 shrink-0 items-center gap-2 pt-2 pr-5 pl-7")
    .children(
      back !== null &&
        h.button
          .attrs({ type: "button", "aria-label": "Kembali" })
          .class(
            "hit -ml-2 grid size-7 shrink-0 cursor-pointer place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground",
          )
          .on("click", back)
          .children(Icon(h, "back")),
      h.h2.class("min-w-0 truncate font-semibold").attr("title", name).children(name),
      h.span.class("shrink-0 text-muted-foreground").children(detail),
    );
