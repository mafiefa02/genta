import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
// The `TestClock` does not wait for an asynchronous read inside a bell.
// oxlint-disable-next-line effecttsgo/node-builtin-import -- see above
import * as NodeFS from "node:fs";

import { BellEngine } from "./bells/bellEngine.ts";
import { layerDatabase } from "./bells/database.ts";
import { LocalClock } from "./bells/localClock.ts";
import { LocalDate, LocalTime, type Weekday } from "./bells/localTime.ts";
import { RingRecord } from "./bells/ringRecord.ts";
import {
  type Bell,
  type BellSound,
  type Calendar,
  type CalendarRow,
  CalendarRowId,
  DayPlanId,
  everyDay,
  NO_DATES,
  ScheduleId,
} from "./bells/schedule.ts";
import { Schedules } from "./bells/schedules.ts";
import {
  NoSpeaker,
  PlayerFailed,
  type Sound,
  SoundFile,
  SoundPlayer,
  SoundUnplayable,
  type Volume,
} from "./bells/soundPlayer.ts";
import { Screen } from "./screen/screen.ts";
import { SoundFolder } from "./sound/soundFolder.ts";

const BUILT_IN = "built-in";
/** What a file holds when the player of this computer cannot play it. */
export const DAMAGED = "damaged";

/**
 * A computer whose wall clock, time zone, and speaker the test controls. The timers run on the
 * `TestClock`, so the wall clock can jump while they stand still, as it does in a sleep.
 */
export const makeComputer = Effect.fnUntraced(function* (zone: string, wallClock: string) {
  const fs = yield* FileSystem.FileSystem;
  const folder = yield* fs.makeTempDirectoryScoped();
  const path = yield* Path.Path;
  const database = path.join(folder, "genta.db");
  const soundsFolder = path.join(folder, "sounds");

  const computer = {
    zone,
    wallOffset: 0,
    speaker: true,
    playerBreaks: false,
    preparation: Duration.zero,
    stopping: Duration.zero,
    warmBreaks: false,
    soundLength: Duration.seconds(10),
    unplayable: new Set<string | null>(),
    /** Every sound that started, with the minute that the wall clock showed. */
    heard: new Array<string>(),
    cut: new Array<string>(),
    /** The volume of every sound that started. */
    volumes: new Array<number>(),
    warmed: new Array<string>(),
    asked: new Array<string>(),
    openWindows: 0,
    mostOpenWindows: 0,
  };

  const clock = LocalClock.make({
    millis: Effect.map(Clock.currentTimeMillis, (millis) => millis + computer.wallOffset),
    zone: Effect.sync(() => DateTime.zoneMakeNamedUnsafe(computer.zone)),
  });

  /** Most tests ring sounds that have a name and no file. */
  const isDamaged = (sound: Sound) => {
    const file = path.join(soundsFolder, sound ?? BUILT_IN);
    return NodeFS.existsSync(file) && NodeFS.readFileSync(file, "utf8") === DAMAGED;
  };

  const play = Effect.fn("computer.play")(function* (sound: Sound, volume: Volume) {
    const name = sound ?? BUILT_IN;
    computer.volumes.push(volume);
    computer.heard.push(`${yield* clock.minute} ${name}`);
    yield* computer.playerBreaks
      ? new PlayerFailed({ cause: "The window closed" })
      : Effect.onInterrupt(Effect.sleep(computer.soundLength), () =>
          Effect.andThen(
            Effect.sleep(computer.stopping),
            Effect.sync(() => computer.cut.push(name)),
          ),
        );
  });

  const openWindow = Effect.acquireRelease(
    Effect.sync(() => {
      computer.openWindows += 1;
      computer.mostOpenWindows = Math.max(computer.mostOpenWindows, computer.openWindows);
    }),
    () =>
      Effect.sync(() => {
        computer.openWindows -= 1;
      }),
  );

  const player = SoundPlayer.of({
    warm: Effect.flatMap(clock.minute, (minute) => {
      computer.warmed.push(minute);
      if (computer.warmBreaks) return Effect.die("The window crashed");
      return Effect.andThen(
        Effect.sleep(computer.preparation),
        Effect.suspend(() => (computer.speaker ? Effect.void : Effect.fail(new NoSpeaker()))),
      );
    }),
    ready: Effect.fn("computer.ready")(function* (sound) {
      computer.asked.push(sound ?? BUILT_IN);
      yield* openWindow;
      yield* Effect.sleep(computer.preparation);
      if (!computer.speaker) return yield* new NoSpeaker();
      if (computer.unplayable.has(sound) || isDamaged(sound)) {
        return yield* new SoundUnplayable({ cause: "The file is damaged" });
      }
      return { play: (volume) => play(sound, volume) };
    }),
  });

  /**
   * Runs Genta on the database file until the effect ends. Each write waits for the disk, which is
   * slow on some CI computers. So a long test without a restart runs on `:memory:`.
   */
  const runGenta = (file: string) =>
    Effect.provide(
      Screen.layer.pipe(
        Layer.provideMerge(BellEngine.layer),
        Layer.provideMerge(RingRecord.layer),
        Layer.provideMerge(Schedules.layer),
        Layer.provideMerge(SoundFolder.layer(soundsFolder)),
        Layer.provideMerge(layerDatabase(file)),
        Layer.provide(Layer.succeed(LocalClock, clock)),
        Layer.provide(Layer.succeed(SoundPlayer, player)),
      ),
      { local: true },
    );

  const setWallClock = Effect.fnUntraced(function* (text: string) {
    const instant = DateTime.makeZonedUnsafe(text.replace(" ", "T"), {
      timeZone: computer.zone,
      adjustForTimeZone: true,
    });
    computer.wallOffset = DateTime.toEpochMillis(instant) - (yield* Clock.currentTimeMillis);
  });
  yield* setWallClock(wallClock);

  /** Makes a file outside of Genta, as a person has it, and gives its path. */
  const makeFile = Effect.fnUntraced(function* (name: string, content: string | Uint8Array) {
    const file = path.join(yield* fs.makeTempDirectoryScoped(), name);
    yield* typeof content === "string"
      ? fs.writeFileString(file, content)
      : fs.writeFile(file, content);
    return file;
  });

  /** Takes the file of a sound away behind Genta's back. */
  const loseSound = Effect.fnUntraced(function* (sound: string) {
    yield* fs.remove(path.join(soundsFolder, sound));
    computer.unplayable.add(sound);
  });

  return {
    computer,
    database,
    soundsFolder,
    makeFile,
    loseSound,
    runGenta: runGenta(database),
    runGentaOn: runGenta,
    setWallClock,
  };
});

export const bell = (time: string, name = "Masuk", sound?: string): Bell => ({
  time: LocalTime.make(time),
  name,
  sound: sound === undefined ? null : SoundFile.make(sound),
});

/** The same bell as an exception. */
export const withSound = (sound: BellSound, plain: Bell): Bell => ({ ...plain, sound });

type Bells = Partial<Record<Weekday, ReadonlyArray<Bell>>>;

const weekOf = (bells: Bells) => everyDay((day) => bells[day] ?? []);

/** The dates of a row, such as `2027-01-18` or `2027-01-18/2027-01-20`. */
const datesOf = (text: string) => {
  const [from = "", to = from] = text.split("/");
  return { from: LocalDate.make(from), to: LocalDate.make(to) };
};

/** A row of the calendar. Its name is its id too. */
export const dayOff = (dates: string, name = "Libur"): CalendarRow => ({
  id: CalendarRowId.make(name),
  name,
  ...datesOf(dates),
  bells: null,
});

export const otherBells = (dates: string, bells: Bells, name = "Jam lain"): CalendarRow => ({
  ...dayOff(dates, name),
  bells: weekOf(bells),
});

export const calendarOf = (
  rows: ReadonlyArray<CalendarRow>,
  later?: { readonly from: string; readonly bells: Bells },
): Calendar => ({
  rows,
  later: later ? { from: LocalDate.make(later.from), week: weekOf(later.bells) } : null,
});

const SCHOOL = ScheduleId.make("school");

export const save = Effect.fnUntraced(function* (
  week: Bells,
  usualSound: Sound = null,
  calendar: Calendar = NO_DATES,
) {
  const schedules = yield* Schedules;
  yield* Effect.all(
    everyDay((day) =>
      schedules.saveDayPlan({ id: DayPlanId.make(day), name: day, bells: week[day] ?? [] }),
    ),
  );
  yield* schedules.saveSchedule({
    id: SCHOOL,
    name: "Reguler",
    sound: usualSound,
    calendar,
    ...everyDay((day) => DayPlanId.make(day)),
  });
});

export const publish = Effect.fnUntraced(function* (
  week: Bells,
  usualSound: Sound = null,
  calendar: Calendar = NO_DATES,
) {
  yield* save(week, usualSound, calendar);
  yield* (yield* RingRecord).publish(SCHOOL);
});

export const JAKARTA = "Asia/Jakarta";
export const MONDAY = "2027-01-18";
export const TUESDAY = "2027-01-19";
export const WEDNESDAY = "2027-01-20";
