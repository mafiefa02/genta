import { LocalMinute } from "@genta/desktop/bells/localTime";
import type { Update } from "@genta/desktop/screen/bridge";
import type { Snapshot } from "@genta/desktop/screen/contract";
import * as DateTime from "effect/DateTime";

import { makeFakeGenta, NO_BELLS, type Refusal, snapshotOf, WEEK } from "./fakeGenta.ts";

type BellOfToday = Snapshot["today"][number];

const NORMAL = snapshotOf();

/** Changes what happened to the bells at some times of today. */
export const happened = (
  changes: Readonly<Record<string, Partial<Pick<BellOfToday, "status" | "problem">>>>,
) => NORMAL.today.map((bell) => Object.assign({}, bell, changes[bell.time]));

export const DRAFT = {
  ...WEEK,
  tuesday: WEEK.tuesday.slice(0, 4),
  wednesday: WEEK.wednesday.slice(0, 4),
};

const shown = (changes: Partial<Snapshot> = {}): Update => ({
  _tag: "Snapshot",
  snapshot: snapshotOf(changes),
});

const REFUSE_ALL: Refusal = {
  SaveDraft: "not-saved",
  DiscardDraft: "not-saved",
  Publish: "not-saved",
  RingNow: "player-failed",
  SetMuted: "not-saved",
  SetVolume: "not-saved",
};

const failing = {
  _tag: "Failing",
  since: DateTime.makeUnsafe("2027-01-19T02:12:00Z"),
  why: "SqlError: database disk image is malformed",
} as const;

export const STATES = {
  normal: () => makeFakeGenta(shown()),
  none: () => makeFakeGenta(shown({ minute: LocalMinute.make("2027-01-23 11:48") })),
  done: () => makeFakeGenta(shown({ minute: LocalMinute.make("2027-01-19 17:00") })),
  missed: () => makeFakeGenta(shown({ today: happened({ "10:00": { status: "missed" } }) })),
  statuses: () =>
    makeFakeGenta(
      shown({
        today: happened({
          "07:15": { status: "rang", problem: "sound-unplayable" },
          "07:30": { status: "interrupted" },
          "09:45": { status: "failed", problem: "player-failed" },
          "10:00": { status: "missed", problem: "no-speaker" },
          "12:00": { status: "ringing" },
          "13:00": { status: "coming", problem: "player-failed" },
          "15:00": { status: "muted" },
        }),
        sounding: true,
      }),
    ),
  speaker: () => makeFakeGenta(shown({ speaker: "absent" })),
  muted: () => makeFakeGenta(shown({ muted: true })),
  sounding: () => makeFakeGenta(shown({ sounding: true })),
  first: () => makeFakeGenta(shown({ live: NO_BELLS })),
  firstSpeaker: () => makeFakeGenta(shown({ live: NO_BELLS, speaker: "absent" })),
  draft: () => makeFakeGenta(shown({ draft: DRAFT })),
  failing: () => makeFakeGenta(shown({ health: failing })),
  failingSpeaker: () => makeFakeGenta(shown({ health: failing, speaker: "absent" })),
  unreadable: () => makeFakeGenta({ _tag: "Unreadable" }),
  refusing: () => makeFakeGenta(shown(), { refusal: REFUSE_ALL }),
  refusingDraft: () => makeFakeGenta(shown({ draft: DRAFT }), { refusal: REFUSE_ALL }),
  silent: () => makeFakeGenta(null),
};
