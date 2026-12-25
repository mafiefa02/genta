import {
  bellsBetween,
  changeToday,
  dayOn,
  endRow,
  kindOfDay,
  overlapOf,
  planFrom,
  toRowName,
} from "@genta/desktop/bells/calendar";
import { addDays, dateOf, lastMinuteOf, timeOf, weekdayOf } from "@genta/desktop/bells/localTime";
import {
  type Calendar,
  type CalendarRow,
  everyDay,
  NO_DATES,
  soundOf,
  toRingingPlan,
  Week,
} from "@genta/desktop/bells/schedule";
import { type CalendarBridge, CalendarReply, Reply, Update } from "@genta/desktop/screen/bridge";
import {
  CalendarCommand,
  Command,
  type CommandFailed,
  Snapshot,
  SoundCommand,
} from "@genta/desktop/screen/contract";
import * as Arr from "effect/Array";
import * as Order from "effect/Order";
import * as Schema from "effect/Schema";

import { isEmpty } from "./editing.ts";
import { draftOf, liveOf } from "./plan.ts";
import type { Sound, SoundFile } from "./sounds.ts";

const decodeWeek = Schema.decodeSync(Week);
const decodeRequest = Schema.decodeSync(Schema.Union([Command, SoundCommand]));
const decodeSnapshot = Schema.decodeSync(Snapshot);
const decodeCalendarCommand = Schema.decodeSync(CalendarCommand);
const encodeCalendarReply = Schema.encodeSync(CalendarReply);
const encodeReply = Schema.encodeSync(Reply);
const encodeUpdate = Schema.encodeSync(Update);

const list = (text: string) =>
  text.split(", ").map((bell) => ({ time: bell.slice(0, 5), name: bell.slice(6), sound: null }));

const USUAL =
  "07:15 Persiapan, 07:30 Mulai, 09:45 Jeda pagi, 10:00 Lanjut, 12:00 Makan siang, 13:00 Lanjut, 15:00 Jeda sore, 15:15 Lanjut, 16:15 Beres-beres, 16:30 Selesai";

export const NO_BELLS = everyDay(() => []);

export const WEEK = decodeWeek({
  ...NO_BELLS,
  monday: list(`07:00 Apel pagi, ${USUAL}`),
  tuesday: list(USUAL),
  wednesday: list(USUAL),
  thursday: list(USUAL),
  friday: list("07:15 Senam pagi, 07:45 Mulai, 09:45 Jeda pagi, 10:00 Lanjut, 11:30 Selesai"),
});

/** The same bells from Monday to Thursday, and others on Friday. */
export const weekWith = (bells: string, friday: string) => {
  const usual = list(bells);
  return decodeWeek({
    ...NO_BELLS,
    monday: usual,
    tuesday: usual,
    wednesday: usual,
    thursday: usual,
    friday: list(friday),
  });
};

/** The same answers that the main process works out, from the same functions. */
const nextOf = (snapshot: Snapshot): Snapshot["next"] => {
  const { minute, muted } = snapshot;
  const today = dateOf(minute);
  const bells = bellsBetween(
    toRingingPlan(liveOf(snapshot)),
    muted ? lastMinuteOf(today) : minute,
    lastMinuteOf(addDays(today, 366)),
  );
  const [next] = bells.take(1);
  return next === undefined ? null : { minute: next.minute, name: next.name };
};

const describeDates = (snapshot: Snapshot): Snapshot => {
  const { minute, calendar } = snapshot;
  const [live, draft] = [liveOf(snapshot), draftOf(snapshot)];
  const today = dateOf(minute);
  return {
    ...snapshot,
    calendar: {
      ...calendar,
      today: kindOfDay(live, today),
      tomorrow: kindOfDay(live, addDays(today, 1)),
      ifPublished: changeToday(live, draft, { minute }),
    },
  };
};

/** A calendar that is live, and the one that waits for its turn. */
export const planned = (live: Partial<Calendar>, draft: Partial<Calendar> = live) => ({
  calendar: {
    ...NORMAL.calendar,
    live: { ...NO_DATES, ...live },
    draft: { ...NO_DATES, ...draft },
  },
});

const NORMAL = decodeSnapshot({
  minute: "2027-01-19 11:48",
  today: [],
  next: null,
  live: WEEK,
  draft: WEEK,
  sounding: false,
  muted: false,
  volume: 70,
  speaker: "present",
  health: { _tag: "Working" },
});

type BellOfToday = Snapshot["today"][number];

/** Names the sound of a bell only when it is not the usual one, as Genta does. */
const withSound = (
  { otherSound: _otherSound, ...bell }: BellOfToday,
  sound: Sound,
  usual: Sound,
): BellOfToday => (sound === usual ? bell : { ...bell, otherSound: sound });

/** The bells that the plan gives today. A day off has none. */
const bellsOfToday = (snapshot: Snapshot, passed: "rang" | "missed" = "rang") => {
  const usual = snapshot.sounds.usual.live;
  const today = dateOf(snapshot.minute);
  const { dayOff, week } = dayOn(liveOf(snapshot), today);
  const bells = dayOff === null ? week[weekdayOf(today)] : [];
  return bells.map(({ time, name, sound }) =>
    withSound(
      {
        time,
        name,
        status: time <= timeOf(snapshot.minute) ? passed : ("coming" as const),
        problem: null,
      },
      soundOf(sound, usual),
      usual,
    ),
  );
};

/** A day that went well up to now, except for `changes`. */
export const snapshotOf = (changes: Partial<Snapshot> = {}): Snapshot => {
  const base = { ...NORMAL, ...changes };
  const next = { ...base, draft: base.live, today: bellsOfToday(base), next: nextOf(base) };
  return describeDates({ ...next, ...changes });
};

type Request = Command | SoundCommand | CalendarCommand;
export type Refusal = Partial<Record<Request["_tag"], CommandFailed["reason"]>>;

/** Keeps what already happened today, and takes the bells that are still to come from the plan. */
const withLive = (snapshot: Snapshot, live: Partial<Snapshot>): Snapshot => {
  const after = { ...snapshot, ...live };
  const [old, usual] = [snapshot.sounds.usual.live, after.sounds.usual.live];
  // A bell that rang keeps the sound that it had then.
  const passed = snapshot.today
    .filter(({ status }) => status !== "coming")
    .map((bell) => withSound(bell, bell.otherSound === undefined ? old : bell.otherSound, usual));
  const coming = bellsOfToday(after).filter(({ status }) => status === "coming");
  return { ...after, today: [...passed, ...coming], next: nextOf(after) };
};

const publish = (snapshot: Snapshot): Snapshot => {
  const draft = draftOf(snapshot);
  const { week, calendar } = planFrom(draft, dateOf(snapshot.minute));
  const { sounds } = snapshot;
  return withLive(snapshot, {
    live: week,
    draft: week,
    sounds: { ...sounds, usual: { live: draft.usualSound, draft: draft.usualSound } },
    calendar: { ...snapshot.calendar, live: calendar, draft: calendar, ended: null },
  });
};

const hearing = (snapshot: Snapshot, heard: Snapshot["sounds"]["heard"]): Snapshot => ({
  ...snapshot,
  sounding: heard !== null,
  sounds: { ...snapshot.sounds, heard },
});

const isSoundCommand = Schema.is(SoundCommand);

const obeySound = (snapshot: Snapshot, command: SoundCommand): Snapshot =>
  SoundCommand.match(command, {
    ChooseUsualSound: ({ sound }) => ({
      ...snapshot,
      sounds: { ...snapshot.sounds, usual: { ...snapshot.sounds.usual, draft: sound } },
    }),
    AddSound: () => snapshot,
    RemoveSound: () => snapshot,
    HearSound: ({ sound }) => hearing(snapshot, { sound }),
    StopHearing: () => (snapshot.sounds.heard === null ? snapshot : hearing(snapshot, null)),
  });

const obey = (snapshot: Snapshot, command: Command): Snapshot =>
  Command.match(command, {
    SaveDraft: ({ week }) => ({ ...snapshot, draft: week }),
    DiscardDraft: () => {
      const { usual } = snapshot.sounds;
      const sounds = { ...snapshot.sounds, usual: { ...usual, draft: usual.live } };
      const calendar = { ...snapshot.calendar, draft: snapshot.calendar.live };
      return { ...snapshot, draft: snapshot.live, sounds, calendar };
    },
    Publish: () => publish(snapshot),
    RingNow: () => ({ ...snapshot, sounding: true }),
    Stop: () => ({
      ...hearing(snapshot, null),
      today: snapshot.today.map((bell) =>
        bell.status === "ringing" ? { ...bell, status: "interrupted" as const } : bell,
      ),
    }),
    SetMuted: ({ muted }) => ({ ...snapshot, muted, next: nextOf({ ...snapshot, muted }) }),
    SetVolume: ({ volume }) => ({ ...snapshot, volume }),
  });

/** The rows that a calendar command leaves, or the reply that refuses it. */
const obeyCalendar = (
  snapshot: Snapshot,
  command: CalendarCommand,
  ended: CalendarRow | null,
): Snapshot | CalendarReply => {
  const { calendar, minute } = snapshot;
  const today = dateOf(minute);
  const change = (edit: (rows: ReadonlyArray<CalendarRow>) => ReadonlyArray<CalendarRow>) => {
    const onRows = ({ rows, later }: Calendar) => ({
      rows: Arr.sortWith(edit(rows), ({ from }) => from, Order.String),
      later,
    });
    return { live: onRows(calendar.live), draft: onRows(calendar.draft) };
  };
  return CalendarCommand.match(command, {
    SaveCalendar: ({ calendar: { rows, later } }) => {
      const clash = overlapOf(rows);
      if (clash !== null) return { _tag: "Overlapping" as const, rows: clash };
      const draft = {
        rows: Arr.sortWith(
          rows.map((row) =>
            row.bells !== null && isEmpty(row.bells) ? { ...row, bells: null } : row,
          ),
          ({ from }) => from,
          Order.String,
        ),
        later,
      };
      return { ...snapshot, calendar: { ...calendar, draft } };
    },
    EndRow: ({ id }) => {
      const row = calendar.live.rows.find((each) => each.id === id);
      if (row === undefined || row.from > today) return { _tag: "Outdated" as const };
      const rows = change((all) => endRow(all, id, today).filter(({ to }) => to >= today));
      return withLive(snapshot, { calendar: { ...calendar, ...rows, ended: toRowName(row) } });
    },
    UndoEnd: () => {
      if (ended === null) return { _tag: "Outdated" as const };
      const clash = overlapOf([...calendar.draft.rows, ended]);
      if (clash !== null) return { _tag: "Overlapping" as const, rows: clash };
      const rows = change((all) => [...all, ended]);
      return withLive(snapshot, { calendar: { ...calendar, ...rows, ended: null } });
    },
  });
};

const played = ({ week, usualSound, calendar }: ReturnType<typeof liveOf>) =>
  [week, ...calendar.rows.map(({ bells }) => bells), calendar.later?.week]
    .flatMap((each) => (each ? Object.values(each).flat() : []))
    .map(({ sound }) => soundOf(sound, usualSound));

const count = (all: ReadonlyArray<Sound>, sound: Sound) =>
  all.filter((each) => each === sound).length;

/** What Genta derives from the files in its folder and from both plans. */
const describeSounds = (snapshot: Snapshot, files: ReadonlySet<SoundFile>): Snapshot => {
  const { sounds } = snapshot;
  const plays = { live: played(liveOf(snapshot)), draft: played(draftOf(snapshot)) };
  const used = new Set([...plays.live, ...plays.draft, sounds.usual.live, sounds.usual.draft]);
  const names = new Set([...files, ...[...used].filter((sound) => sound !== null)]);
  const added = Arr.sort(names, Order.String).map((sound) => ({
    sound,
    isMissing: !files.has(sound),
    bells: { live: count(plays.live, sound), draft: count(plays.draft, sound) },
    isUsed: used.has(sound),
  }));
  return { ...snapshot, sounds: { ...sounds, added } };
};

type Encoded =
  | typeof Command.Encoded
  | typeof SoundCommand.Encoded
  | typeof CalendarCommand.Encoded;

const isEncodedCalendar = (command: Encoded): command is typeof CalendarCommand.Encoded =>
  Object.hasOwn(CalendarCommand.cases, command._tag);

type Options = {
  readonly refusal?: Refusal;
  /** Holds back the update of a command, which can come after the reply, until `repeat`. */
  readonly isLate?: boolean;
  /** The sounds in Genta's folder. A sound in use that is not here is missing. */
  readonly files?: ReadonlyArray<SoundFile>;
  /** What comes of the file window. Without it, the window stays open until `closeFileWindow`. */
  readonly picked?: Reply;
  /** What `RemoveSound` answers instead of removing the sound. */
  readonly removal?: Reply;
};

/** Stands in for the main process: it obeys at once, and has no clock and no sound. */
export const makeFakeGenta = (
  first: Update | null,
  { refusal = {}, isLate = false, files: present = [], picked, removal }: Options = {},
) => {
  const commands: Array<Request> = [];
  const listeners = new Set<Parameters<CalendarBridge["subscribe"]>[0]>();
  const files = new Set(present);
  const describe = (update: Update | null) =>
    update?._tag === "Snapshot"
      ? { ...update, snapshot: describeDates(describeSounds(update.snapshot, files)) }
      : update;
  let current = describe(first);
  const tell = (update: Update | null) => {
    current = describe(update);
    if (current !== null) for (const listener of listeners) listener(encodeUpdate(current));
  };
  const answer = (reply: Reply) => {
    if (reply._tag === "Added") {
      files.add(reply.sound);
      tell(current);
    }
    return encodeReply(reply);
  };
  let closeFileWindow: ((reply: Reply) => void) | undefined;
  const askForFile = () =>
    picked === undefined
      ? new Promise<typeof Reply.Encoded>((resolve) => {
          closeFileWindow = (reply) => resolve(answer(reply));
        })
      : Promise.resolve(answer(picked));
  const show = (snapshot: Snapshot) => {
    const update = { _tag: "Snapshot", snapshot } as const;
    if (isLate) current = describe(update);
    else tell(update);
  };
  let ended: CalendarRow | null = null;
  const runCalendar = (command: CalendarCommand): CalendarReply => {
    const reason = refusal[command._tag];
    if (reason !== undefined) return { _tag: "Failed", reason };
    if (current?._tag !== "Snapshot") return { _tag: "Done" };
    const { snapshot } = current;
    const next = obeyCalendar(snapshot, command, ended);
    if ("_tag" in next) return next;
    if (command._tag === "EndRow") {
      ended = snapshot.calendar.live.rows.find(({ id }) => id === command.id) ?? null;
    }
    show(next);
    return { _tag: "Done" };
  };
  function run(encoded: typeof CalendarCommand.Encoded): Promise<typeof CalendarReply.Encoded>;
  function run(
    encoded: typeof Command.Encoded | typeof SoundCommand.Encoded,
  ): Promise<typeof Reply.Encoded>;
  function run(encoded: Encoded) {
    if (isEncodedCalendar(encoded)) {
      const command = decodeCalendarCommand(encoded);
      commands.push(command);
      return Promise.resolve(encodeCalendarReply(runCalendar(command)));
    }
    const command = decodeRequest(encoded);
    commands.push(command);
    const reason = refusal[command._tag];
    if (reason !== undefined) return Promise.resolve(encodeReply({ _tag: "Failed", reason }));
    if (command._tag === "AddSound") return askForFile();
    if (command._tag === "RemoveSound") {
      if (removal !== undefined) return Promise.resolve(encodeReply(removal));
      files.delete(command.sound);
    }
    if (command._tag === "Publish") ended = null;
    if (current?._tag === "Snapshot") {
      const { snapshot } = current;
      show(isSoundCommand(command) ? obeySound(snapshot, command) : obey(snapshot, command));
    }
    return Promise.resolve(encodeReply({ _tag: "Done" }));
  }
  const bridge: CalendarBridge = {
    run,
    subscribe: (listener) => {
      listeners.add(listener);
      if (current !== null) listener(encodeUpdate(current));
      return () => listeners.delete(listener);
    },
  };
  return {
    bridge,
    commands,
    tell,
    repeat: () => tell(current),
    /** What Genta knows now. */
    now: () => {
      if (current?._tag !== "Snapshot") throw new Error("This Genta has no snapshot.");
      return current;
    },
    /** Changes what Genta knows, before the page hears of it. */
    replaceQuietly: (update: Update) => {
      current = describe(update);
    },
    closeFileWindow: (reply: Reply) => closeFileWindow?.(reply),
  };
};
