import { addDays, dateOf, timeOf, toMinute, weekdayOf } from "@genta/desktop/bells/localTime";
import { everyDay, soundOf, Week } from "@genta/desktop/bells/schedule";
import { Reply, type SoundBridge, Update } from "@genta/desktop/screen/bridge";
import {
  Command,
  type CommandFailed,
  Snapshot,
  SoundCommand,
} from "@genta/desktop/screen/contract";
import * as Arr from "effect/Array";
import * as Order from "effect/Order";
import * as Schema from "effect/Schema";

import type { Sound, SoundFile } from "./sounds.ts";

const decodeWeek = Schema.decodeSync(Week);
const decodeRequest = Schema.decodeSync(Schema.Union([Command, SoundCommand]));
const decodeSnapshot = Schema.decodeSync(Snapshot);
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

const nextOf = ({ minute, live, muted }: Pick<Snapshot, "minute" | "live" | "muted">) =>
  Arr.range(0, 7)
    .flatMap((days) => {
      const date = addDays(dateOf(minute), days);
      if (days === 0 && muted) return [];
      return live[weekdayOf(date)].map(({ time, name }) => ({
        minute: toMinute(date, time),
        name,
      }));
    })
    .find((bell) => bell.minute > minute) ?? null;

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

/** A day that went well up to now, except for `changes`. */
export const snapshotOf = (changes: Partial<Snapshot> = {}): Snapshot => {
  const base = { ...NORMAL, ...changes };
  const now = timeOf(base.minute);
  const usual = base.sounds.usual.live;
  const today = base.live[weekdayOf(dateOf(base.minute))].map(({ time, name, sound }) =>
    withSound(
      {
        time,
        name,
        status: time <= now ? ("rang" as const) : ("coming" as const),
        problem: null,
      },
      soundOf(sound, usual),
      usual,
    ),
  );
  return { ...base, today, next: nextOf(base), draft: base.live, ...changes };
};

type Request = Command | SoundCommand;
export type Refusal = Partial<Record<Request["_tag"], CommandFailed["reason"]>>;

const publish = (snapshot: Snapshot): Snapshot => {
  const live = snapshot.draft;
  const { usual } = snapshot.sounds;
  const sounds = { ...snapshot.sounds, usual: { ...usual, live: usual.draft } };
  const { minute, muted } = snapshot;
  const { today, next } = snapshotOf({ minute, muted, live, sounds });
  // A bell that rang keeps the sound that it had then.
  const passed = snapshot.today
    .filter(({ status }) => status !== "coming")
    .map((bell) =>
      withSound(bell, bell.otherSound === undefined ? usual.live : bell.otherSound, usual.draft),
    );
  const coming = today.filter(({ status }) => status === "coming");
  return { ...snapshot, live, next, sounds, today: [...passed, ...coming] };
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
      return { ...snapshot, draft: snapshot.live, sounds };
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

const played = (week: Week, usual: Sound) =>
  Object.values(week)
    .flat()
    .map(({ sound }) => soundOf(sound, usual));

const count = (all: ReadonlyArray<Sound>, sound: Sound) =>
  all.filter((each) => each === sound).length;

/** What Genta derives from the files in its folder and from both weeks. */
const describeSounds = (snapshot: Snapshot, files: ReadonlySet<SoundFile>): Snapshot => {
  const { live, draft, sounds } = snapshot;
  const plays = { live: played(live, sounds.usual.live), draft: played(draft, sounds.usual.draft) };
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

type Options = {
  readonly refusal?: Refusal;
  /** Holds back the update of a command, which can come after the reply, until `repeat`. */
  readonly isLate?: boolean;
  /** The sounds in Genta's folder. A sound in use that is not here is missing. */
  readonly files?: ReadonlyArray<SoundFile>;
  /** What comes of the file window. Without it, the window stays open until `closeFileWindow`. */
  readonly picked?: Reply;
};

/** Stands in for the main process: it obeys at once, and has no clock and no sound. */
export const makeFakeGenta = (
  first: Update | null,
  { refusal = {}, isLate = false, files: present = [], picked }: Options = {},
) => {
  const commands: Array<Request> = [];
  const listeners = new Set<Parameters<SoundBridge["subscribe"]>[0]>();
  const files = new Set(present);
  const describe = (update: Update | null) =>
    update?._tag === "Snapshot"
      ? { ...update, snapshot: describeSounds(update.snapshot, files) }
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
  const bridge: SoundBridge = {
    run: (encoded) => {
      const command = decodeRequest(encoded);
      commands.push(command);
      const reason = refusal[command._tag];
      if (reason !== undefined) return Promise.resolve(encodeReply({ _tag: "Failed", reason }));
      if (command._tag === "AddSound") return askForFile();
      if (command._tag === "RemoveSound") files.delete(command.sound);
      if (current?._tag === "Snapshot") {
        const { snapshot } = current;
        const next = isSoundCommand(command)
          ? obeySound(snapshot, command)
          : obey(snapshot, command);
        const update = { _tag: "Snapshot", snapshot: next } as const;
        if (isLate) current = describe(update);
        else tell(update);
      }
      return Promise.resolve(encodeReply({ _tag: "Done" }));
    },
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
    closeFileWindow: (reply: Reply) => closeFileWindow?.(reply),
  };
};
