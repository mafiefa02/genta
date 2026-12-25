import type * as View from "effect/ui/View";
import type * as Html from "effect/ui/html/Html";

// Lucide icons (ISC license).
const PATHS = {
  bell: "M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a2 2 0 0 0 3.4 0",
  check: "M20 6 9 17l-5-5",
  cross: "M18 6 6 18M6 6l12 12",
  down: "m6 9 6 6 6-6",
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

/** A sentence about something that went wrong. */
export const Alert = <M>(h: Html.H<M>) =>
  h.p.attr("role", "alert").class("font-medium text-pretty wrap-anywhere text-alarm");

/** The bar at the bottom: one sentence, then the buttons that answer it. */
export const Footer = <M, C extends View.Children<M>>(
  h: Html.H<M>,
  options: { readonly note: View.Input<M>; readonly buttons: C },
) =>
  h.footer
    .class("flex min-h-14 shrink-0 items-center gap-2 border-t border-border py-2 pr-5 pl-7")
    .children(h.div.class("mr-auto min-w-0").children(options.note), options.buttons);
