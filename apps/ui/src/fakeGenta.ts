import { addDays, dateOf, timeOf, toMinute, weekdayOf } from "@genta/desktop/bells/localTime";
import { everyDay, Week } from "@genta/desktop/bells/schedule";
import { type Bridge, Reply, Update } from "@genta/desktop/screen/bridge";
import { Command, type CommandFailed, Snapshot } from "@genta/desktop/screen/contract";
import * as Arr from "effect/Array";
import * as Schema from "effect/Schema";

const decodeWeek = Schema.decodeSync(Week);
const decodeCommand = Schema.decodeSync(Command);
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

/** A day that went well up to now, except for `changes`. */
export const snapshotOf = (changes: Partial<Snapshot> = {}): Snapshot => {
  const base = { ...NORMAL, ...changes };
  const now = timeOf(base.minute);
  const today = base.live[weekdayOf(dateOf(base.minute))].map(({ time, name }) => ({
    time,
    name,
    status: time <= now ? ("rang" as const) : ("coming" as const),
    problem: null,
  }));
  return { ...base, today, next: nextOf(base), draft: base.live, ...changes };
};

export type Refusal = Partial<Record<Command["_tag"], CommandFailed["reason"]>>;

const publish = (snapshot: Snapshot): Snapshot => {
  const live = snapshot.draft;
  const { today, next } = snapshotOf({ minute: snapshot.minute, muted: snapshot.muted, live });
  const passed = snapshot.today.filter(({ status }) => status !== "coming");
  const coming = today.filter(({ status }) => status === "coming");
  return { ...snapshot, live, next, today: [...passed, ...coming] };
};

const obey = (snapshot: Snapshot, command: Command): Snapshot =>
  Command.match(command, {
    SaveDraft: ({ week }) => ({ ...snapshot, draft: week }),
    DiscardDraft: () => ({ ...snapshot, draft: snapshot.live }),
    Publish: () => publish(snapshot),
    RingNow: () => ({ ...snapshot, sounding: true }),
    Stop: () => ({
      ...snapshot,
      sounding: false,
      today: snapshot.today.map((bell) =>
        bell.status === "ringing" ? { ...bell, status: "interrupted" as const } : bell,
      ),
    }),
    SetMuted: ({ muted }) => ({ ...snapshot, muted, next: nextOf({ ...snapshot, muted }) }),
    SetVolume: ({ volume }) => ({ ...snapshot, volume }),
  });

/**
 * Stands in for the main process: it obeys at once, and has no clock and no sound. `isLate` holds
 * back the update of a command, which can come after the reply, until `repeat`.
 */
export const makeFakeGenta = (
  first: Update | null,
  { refusal = {}, isLate = false }: { refusal?: Refusal; isLate?: boolean } = {},
) => {
  const commands: Array<Command> = [];
  const listeners = new Set<Parameters<Bridge["subscribe"]>[0]>();
  let current = first;
  const tell = (update: Update | null) => {
    current = update;
    if (update !== null) for (const listener of listeners) listener(encodeUpdate(update));
  };
  const bridge: Bridge = {
    run: (encoded) => {
      const command = decodeCommand(encoded);
      commands.push(command);
      const reason = refusal[command._tag];
      if (reason !== undefined) return Promise.resolve(encodeReply({ _tag: "Failed", reason }));
      if (current?._tag === "Snapshot") {
        const update = { _tag: "Snapshot", snapshot: obey(current.snapshot, command) } as const;
        if (isLate) current = update;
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
  return { bridge, commands, tell, repeat: () => tell(current) };
};
