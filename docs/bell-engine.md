# Bell engine

The bell engine decides when a bell rings, plays it, and records what happened. It lives in `apps/desktop/src/bells` and has no screens. [plan.md](plan.md) has the three rules that it must keep.

## Words

- A **bell** is a time, a name, and a sound in a day plan.
- The **live week** is the list of bells for each weekday that the engine follows. Saving a day plan or a schedule never changes the live week. Only `publish` replaces it. That is rule 3.
- A **minute** is a local date and a wall-clock time, such as `2027-01-19 06:45`. Both are stored as text, so no time zone can move them.
- A **ring** is one bell on one date. It is a row in the `ring` table, and the screens read that row.

## The record holds only what the clock has reached

The `ring` table has rows only for minutes that the clock has reached. The engine does not store the future. It works the future out from the live week when a screen asks.

A stored future would have to be corrected after every publish and every clock change, and one missed correction would ring an old bell. With no stored future, a publish replaces one value, and the next minute follows the new week.

## A ring's life

| State         | Meaning                                                                     |
| ------------- | --------------------------------------------------------------------------- |
| `waiting`     | It has made no sound. It may carry a `problem`, such as `no-speaker`.       |
| `ringing`     | Genta claimed it. The sound starts only after the claim is on disk.         |
| `rang`        | The sound played to its end.                                                |
| `interrupted` | The sound was cut. Genta quit, the power failed, or a later bell took over. |
| `failed`      | The sound could not start or finish after the claim. `problem` says why.    |

Only a `waiting` ring can be claimed, and no ring returns to `waiting`. So a bell never rings twice, even when the power fails during a bell. The cost is one lost bell when Genta dies between the claim and the sound. That ring is recorded as `interrupted`.

A `waiting` ring whose minute has passed was **missed**. Genta works that out from the clock and never stores it, so a wrong clock cannot mark a bell as missed for good.

## Late bells

A bell may ring only while the clock shows its minute. A 06:45 bell can start at 06:45:59, and it cannot start at 06:46.

- One minute covers the delays that Genta recovers from by itself: a restart, a speaker that reconnects, and a small clock correction.
- A later bell tells the school the wrong time, and that is worse than silence. Staff see that the bell was missed and can ring it by hand.

## The loop

Genta looks at the clock at every full minute, and at least every five seconds. The same look handles a clock change, a new time zone, a wake from sleep, and a publish, so none of them needs its own event.

At each look, Genta does three things:

1. **Catches up.** For each minute since the last look, up to the current one, it writes a `waiting` ring for every bell of the live week in that minute. It skips a minute that already has rings. It goes back 31 days at most, so the bells of a day when the computer was off are recorded as missed. The first run starts at the current minute.
2. **Warms the player** when the next minute has a bell.
3. **Rings** each `waiting` ring of the current minute, in order. A bell of a later minute cuts off an earlier bell that is still playing.

The catch-up and its position are saved in one transaction.

When the clock is behind the saved position, the clock was set back. Genta then deletes the `waiting` rings from the current minute on, and catches up again from the current minute. It keeps every minute in which a ring is no longer `waiting`, whole, and adds nothing to that minute. So a bell that rang does not ring again when its minute repeats, and a bell that was missed under the wrong clock gets its chance.

A look that fails is logged and shown in `health`. The next look runs as usual.

## Ringing one bell

1. Ask the player for the sound with `ready`. When the file is missing or damaged, note `sound-unplayable` on the ring and use the bell that ships with Genta. When there is no speaker or the player failed, note the problem, wait two seconds, and try again while the clock still shows the minute.
2. Read the clock again. When the minute is over, leave the ring `waiting`. It was missed.
3. Claim the ring: one `UPDATE` from `waiting` to `ringing`, committed with `synchronous = FULL`.
4. Play, then record `rang`, `failed`, or `interrupted`. No interrupt may fall between the claim and that record without the record being written. Nothing is tried twice after the claim.

When Genta starts, every `ringing` ring becomes `interrupted`, because the last run died during it.

## Publishing

`publish` copies a schedule into the live week. It first catches up under the old week, then replaces the week, in one transaction. So a publish changes only the minutes that have not begun. A publish at 06:45:20 does not ring the 06:45 bell again, and a bell that moved from 06:45 to 07:10 rings at 07:10.

## What a screen reads

- The rings of a date, each with a status. The status adds `missed` to the states above.
- For today, the bells still to come, worked out from the live week.
- `health`: working, or failing since when and why.

## Sound

Electron's main process cannot play audio, so a hidden window plays it. [soundPlayer.ts](../apps/desktop/src/bells/soundPlayer.ts) is the whole contract between the engine and that window. Bells and previews use the same player.
