import { LocalMinute } from "@genta/desktop/bells/localTime";
import type { Update } from "@genta/desktop/screen/bridge";
import type { Snapshot } from "@genta/desktop/screen/contract";
import * as DateTime from "effect/DateTime";

import { Volume } from "./definition.ts";
import { makeFakeGenta, NO_BELLS, type Refusal, snapshotOf, WEEK } from "./fakeGenta.ts";

type BellOfToday = Snapshot["today"][number];

const NORMAL = snapshotOf();

/** Changes what happened to the bells at some times of today. */
export const happened = (
  changes: Readonly<Record<string, Partial<Pick<BellOfToday, "status" | "problem">>>>,
  { today }: Pick<Snapshot, "today"> = NORMAL,
) => today.map((bell) => Object.assign({}, bell, changes[bell.time]));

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

/** After the last bell. */
export const EVENING = snapshotOf({ minute: LocalMinute.make("2027-01-19 17:00") });
const AFTERNOON = LocalMinute.make("2027-01-19 13:01");
const NOON = LocalMinute.make("2027-01-19 12:00");

/** The user added every bell of today at this minute, so those before it were never due. */
const publishedAt = (minute: LocalMinute) => {
  const { today } = snapshotOf({ minute });
  return { minute, today: today.filter(({ status }) => status === "coming") };
};

const LONG_NAMES: Readonly<Record<string, string>> = {
  "12:00": "Istirahat makan siang dan salat berjamaah",
  "15:00": "Pertanggungjawabanpenyelenggaraankegiatan",
  "16:30": "Selesai, periksa semua ruangan, matikan lampu dan kipas, lalu kunci pintu depan",
};
const LONG_WEEK = {
  ...WEEK,
  tuesday: WEEK.tuesday.map((bell) =>
    Object.assign({}, bell, { name: LONG_NAMES[bell.time] ?? bell.name }),
  ),
};

const failing = {
  _tag: "Failing",
  since: DateTime.makeUnsafe("2027-01-19T02:12:00Z"),
  why: "SqlError: database disk image is malformed",
} as const;

export const STATES = {
  normal: () => makeFakeGenta(shown()),
  none: () => makeFakeGenta(shown({ minute: LocalMinute.make("2027-01-23 11:48") })),
  done: () => makeFakeGenta(shown({ minute: EVENING.minute })),
  addedLate: () => makeFakeGenta(shown(publishedAt(NORMAL.minute))),
  addedAfterAll: () => makeFakeGenta(shown(publishedAt(EVENING.minute))),
  missed: () => makeFakeGenta(shown({ today: happened({ "10:00": { status: "missed" } }) })),
  missedLast: () =>
    makeFakeGenta(
      shown({
        minute: EVENING.minute,
        today: happened({ "16:30": { status: "missed", problem: "no-speaker" } }, EVENING),
      }),
    ),
  retrying: () =>
    makeFakeGenta(
      shown({
        minute: NOON,
        next: { minute: NOON, name: "Makan siang" },
        today: happened({ "12:00": { problem: "no-speaker" } }),
      }),
    ),
  statuses: () =>
    makeFakeGenta(
      shown({
        minute: NOON,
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
  speakerDone: () => makeFakeGenta(shown({ minute: EVENING.minute, speaker: "absent" })),
  speakerRetrying: () =>
    makeFakeGenta(
      shown({
        minute: NOON,
        next: { minute: NOON, name: "Makan siang" },
        today: happened({ "12:00": { problem: "no-speaker" } }),
        speaker: "absent",
      }),
    ),
  muted: () => makeFakeGenta(shown({ muted: true })),
  sounding: () => makeFakeGenta(shown({ sounding: true })),
  ringing: () =>
    makeFakeGenta(
      shown({ minute: NOON, today: happened({ "12:00": { status: "ringing" } }), sounding: true }),
    ),
  silentVolume: () => makeFakeGenta(shown({ volume: Volume.make(0) })),
  firstSilentVolume: () => makeFakeGenta(shown({ live: NO_BELLS, volume: Volume.make(0) })),
  longNames: () => makeFakeGenta(shown({ live: LONG_WEEK })),
  longWord: () => makeFakeGenta(shown({ live: LONG_WEEK, minute: AFTERNOON })),
  longWordFailing: () =>
    makeFakeGenta(shown({ live: LONG_WEEK, minute: AFTERNOON, health: failing })),
  longSounding: () => makeFakeGenta(shown({ live: LONG_WEEK, minute: AFTERNOON, sounding: true })),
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
