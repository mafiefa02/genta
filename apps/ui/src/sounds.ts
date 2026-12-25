import { type BellSound, Schedule, SHIPPED_BELL, soundOf } from "@genta/desktop/bells/schedule";
import { Reply } from "@genta/desktop/screen/bridge";
import type { Snapshot } from "@genta/desktop/screen/contract";

import { listOf, quoted } from "./words.ts";

export const { sound: Sound } = Schedule.fields;
export type Sound = typeof Sound.Type;
export const { sound: SoundFile } = Reply.cases.Added.fields;
export type SoundFile = typeof SoundFile.Type;

type Sounds = Snapshot["sounds"];

const withoutType = (file: SoundFile) => file.replace(/\.[^.]*$/, "");

export const nameOf = (sound: Sound) => (sound === null ? "Bel bawaan" : withoutType(sound));

/** The name inside a sentence. */
export const quote = (sound: Sound) => (sound === null ? "bel bawaan" : quoted(withoutType(sound)));

/** Whether the bell that ships with Genta has to stand in for it. */
export const isLost = (sound: Sound, { added }: Sounds) =>
  sound !== null && !added.some((each) => each.sound === sound && !each.isMissing);

/** The sound of a live bell, when it is not the usual one. */
export const otherSoundOf = (sound: BellSound, { usual }: Sounds) => {
  const played = soundOf(sound, usual.live);
  return played === usual.live ? undefined : played;
};

/** The usual sound that the user chose, in the form that a bell has. */
export const chosenUsual = ({ usual }: Sounds): BellSound => usual.draft ?? SHIPPED_BELL;

export const isUsualWaiting = ({ usual }: Sounds) => usual.draft !== usual.live;

/** The missing sounds that a live bell should play, and what happens to those bells. */
export const aboutLost = ({
  live,
  sounds,
  calendar,
}: Pick<Snapshot, "live" | "sounds" | "calendar">) => {
  const { rows, later } = calendar.live;
  const weeks = [live, ...rows.map(({ bells }) => bells), later?.week];
  const all = weeks.flatMap((week) => (week ? Object.values(week).flat() : []));
  return sounds.added
    .filter(({ isMissing, bells }) => isMissing && bells.live > 0)
    .map(({ sound }) => {
      const names = new Set(
        all
          .filter((bell) => soundOf(bell.sound, sounds.usual.live) === sound)
          .map(({ name }) => name),
      );
      // A count would take in every day of the week, and the user sees one day.
      const some = names.size > 2 ? [...[...names].slice(0, 2), "bel lainnya"] : [...names];
      const who = sound === sounds.usual.live ? "Semua bel dengan suara biasa" : listOf(some);
      return {
        title: `${quote(sound)} hilang`,
        detail: `${who} memakai bel bawaan sampai berkasnya ditambahkan lagi.`,
      };
    });
};
