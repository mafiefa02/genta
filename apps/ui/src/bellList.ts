import { showTime, type Weekday } from "@genta/desktop/bells/localTime";
import type { Bell } from "@genta/desktop/bells/schedule";
import type { Snapshot } from "@genta/desktop/screen/contract";
import type * as View from "effect/ui/View";
import type * as Html from "effect/ui/html/Html";

import { Icon } from "./parts.ts";
import { isLost, nameOf, otherSoundOf, type Sound } from "./sounds.ts";
import { DAY, WEEKDAYS } from "./words.ts";

const TONE = {
  plain: { row: "", words: "" },
  past: { row: "text-muted-foreground", words: "" },
  now: { row: "font-semibold text-accent-text", words: "" },
  // The bell is not lost yet, so it must not look like one that is.
  atRisk: { row: "", words: "font-semibold text-alarm" },
  lost: { row: "font-semibold text-alarm", words: "" },
};

export type Status = {
  readonly tone: keyof typeof TONE;
  readonly words: string | null;
  readonly icon?: "bell" | "check" | "cross";
};

/** The sound of a bell that differs from the others. */
export type Other = { readonly sound: Sound; readonly isLost: boolean };

export const otherOf = ({ sound }: Bell, sounds: Snapshot["sounds"]): Other | null => {
  const other = otherSoundOf(sound, sounds);
  return other === undefined ? null : { sound: other, isLost: isLost(other, sounds) };
};

const OtherSound = <M>(h: Html.H<M>, other: Other) => {
  const name = `${nameOf(other.sound)}${other.isLost ? " hilang" : ""}`;
  return h.span
    .attr("title", name)
    .class(
      "inline-flex max-w-full items-center gap-1.25 align-top",
      other.isLost ? "font-medium text-warning" : "font-normal text-muted-foreground",
    )
    .children(
      Icon(h, other.isLost ? "warning" : "note", "size-3.5"),
      h.span.class("truncate").children(name),
    );
};

export const BellRow = <M>(
  h: Html.H<M>,
  bell: Pick<Bell, "time" | "name">,
  status: Status | null,
  other: Other | null,
) => {
  const tone = TONE[status?.tone ?? "plain"];
  return h.li
    .class(
      "grid min-h-control-row grid-cols-[64px_minmax(0,1fr)_auto] items-center border-b border-muted py-1 last:border-0",
      tone.row,
    )
    .children(
      h.span.class(tone.row === "" ? "font-medium" : null).children(showTime(bell.time)),
      h.span
        .class("pr-3 wrap-anywhere")
        .children(
          other ? [h.span.class("mr-3").children(bell.name), OtherSound(h, other)] : bell.name,
        ),
      h.span
        .class("flex items-center gap-1.5", tone.words)
        .children(
          status?.icon && status.icon !== "check" && Icon(h, status.icon),
          status?.words,
          status?.icon === "check" &&
            h.span
              .attrs({ role: "img", "aria-label": "Berbunyi" })
              .class("text-success")
              .children(Icon(h, "check")),
        ),
    );
};

/** The bells of one weekday, from top to bottom. */
export const BellList = <M, C extends View.Children<M>>(h: Html.H<M>, day: Weekday, rows: C) =>
  h.ul
    .attrs({ "aria-label": `Bel hari ${DAY[day]}`, tabindex: "0" })
    .class("min-h-0 flex-1 overflow-y-auto pt-1 pr-5 pb-3 pl-7 -outline-offset-2")
    .children(rows);

export const PLACEHOLDER =
  "flex flex-1 flex-col items-center justify-center gap-4 px-7 pb-14 text-center";
export const SENTENCE = "callout font-semibold text-balance";

type Tabs<M> = {
  readonly picked: Weekday;
  readonly now?: Weekday;
  readonly days?: ReadonlyArray<Weekday>;
  /** The names of the days off among the dates that the tabs stand for. */
  readonly daysOff?: ReadonlyMap<Weekday, string>;
  readonly onPick: (day: Weekday) => M;
};

/** The weekdays above a list of bells. */
export const DayTabs = <M>(
  h: Html.H<M>,
  { picked, now, days = WEEKDAYS, daysOff, onPick }: Tabs<M>,
) =>
  h.div
    .attrs({ role: "group", "aria-label": "Hari" })
    .class("flex gap-5.5")
    .children(
      days.map((each) => {
        const dayOff = daysOff?.get(each);
        const isPicked = each === picked;
        return h.button
          .key(each)
          .attrs({
            type: "button",
            "aria-label": DAY[each],
            "aria-pressed": `${isPicked}`,
            "aria-current": each === now ? "date" : undefined,
            // A screen reader reads it after the name, because the line through the name is silent.
            title: dayOff === undefined ? undefined : `Libur: ${dayOff}`,
          })
          .class(
            "hit h-7 cursor-pointer border-b-2",
            isPicked
              ? "border-primary font-semibold text-accent-text"
              : "border-transparent hover:text-foreground",
            !isPicked && (each === now ? "font-semibold" : "text-muted-foreground"),
            dayOff !== undefined && "line-through",
          )
          .on("click", onPick(each))
          .children(DAY[each].slice(0, 3));
      }),
    );
