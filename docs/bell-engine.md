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
| `withdrawn`   | The clock was set back before it, or its minute had already rung.           |
| `ringing`     | Genta claimed it. The sound starts only after the claim is on disk.         |
| `rang`        | The sound played to its end.                                                |
| `interrupted` | The sound was cut. Genta quit, the power failed, or another bell took over. |
| `failed`      | The sound could not start or finish after the claim. `problem` says why.    |

Only a `waiting` ring can be claimed, and no claimed ring returns to `waiting` or `withdrawn`. So a bell never rings twice, even when the power fails during a bell. The cost is one lost bell when Genta dies between the claim and the sound. That ring is recorded as `interrupted`.

A `waiting` ring whose minute has passed was **missed**. Genta works that out from the clock and never stores it, so a wrong clock cannot mark a bell as missed for good.

`withdrawn` is a state in the database only. A screen shows such a ring as missed once the clock has reached its minute, and leaves it out before that. Genta never deletes a ring.

## Late bells

A bell may ring only while the clock shows its minute. A 06:45 bell can start at 06:45:59, and it cannot start at 06:46.

- One minute covers the delays that Genta recovers from by itself: a restart, a speaker that reconnects, and a small clock correction.
- A later bell tells the school the wrong time, and that is worse than silence. Staff see that the bell was missed and can ring it by hand.

## The loop

Genta looks at the clock at every full minute, and at least every five seconds. The same look handles a clock change, a new time zone, a wake from sleep, and a publish, so none of them needs its own event.

At each look, Genta does three things:

1. **Catches up.** For each minute since the last look, up to the current one, it writes a `waiting` ring for every bell of the live week in that minute. A minute that already has rings follows the rules in [When the clock changes](#when-the-clock-changes). It goes back 31 days at most, so the bells of a day when the computer was off are recorded as missed. The first run starts at the current minute.
2. **Warms the player** when the next minute has a bell. It does this once for each such minute, because each call may open a window.
3. **Rings** each `waiting` ring of the current minute, in order. A bell cuts off a bell of another minute that is still playing.

The look never waits for the player, so a player that hangs cannot stop the clock. A new bell does wait until every older sound has stopped, so two bells never play at once.

The catch-up and its position are saved in one transaction. Genta reads the clock inside that transaction. An earlier reading could be older than a position that a publish has just saved, and Genta would take it for a clock that was set back.

A look that fails is logged and shown in `health`. The next look runs as usual. When a claim or the end of a bell cannot be written, the next look reports that failure too, even when another bell has taken over. `health` shows the result of the last look only, so the next look that succeeds sets it back to working, about five seconds later. The log keeps every failure.

## When the clock changes

When the clock is behind the saved position, the clock was set back. Every `waiting` ring from the current minute on becomes `withdrawn`, and Genta catches up again from the current minute. The bells of those minutes were recorded under a clock that was wrong, or the clock is wrong now. Genta cannot know which, so it keeps the rings and lets none of them ring.

When Genta catches up with a minute that already has rings, there are three cases:

- **A ring of the minute was claimed.** The minute does not ring again. Bells of the live week that have no ring there are recorded as `withdrawn`, because they will not ring.
- **A ring of the minute is `waiting`.** The minute is already recorded, and Genta changes nothing.
- **Every ring of the minute is `withdrawn`.** The rings whose bell is in the live week become `waiting` again. In the current minute they also lose their old `problem`, because they get a new chance. In a past minute they keep it, because it is still the only known reason. The other bells of the live week get new rings. A ring whose bell was taken out of the week stays `withdrawn`.

A ring and a bell match when the minute, the name, and the sound are the same.

So a bell that rang does not ring again when its minute repeats, and a bell that was missed under the wrong clock gets its chance.

### Jumps of more than 31 days

A computer with an empty battery starts years in the past, often at the same date every time, until someone or the internet corrects its clock. Somebody can also set a wrong year. So when the clock jumps by more than 31 days from the saved position, in either direction, Genta sets the old position aside. It follows the new clock, because that clock is all it has.

A later jump of more than 31 days can bring the clock back to within 31 days of the position that was set aside, or past it. A wrong date is also corrected in shorter steps, or after the computer was off for some days. So a clock that is set back by 31 days or less counts as a return too, when the position that was set aside is earlier than the saved position and at most 31 days away from the new time.

In both cases, Genta goes on from the position that was set aside, as if the clock had never left. Without this rule, it would fill the last 31 days with bells of the live week, or miss the bells that passed while the clock was wrong.

## Ringing one bell

1. Ask the player for the sound with `ready`. When the file is missing or damaged, use the bell that ships with Genta. When nothing can play, note the problem on the ring and go on to the next ring of the minute.
2. Read the clock again. When the minute is over, leave the ring `waiting`. It was missed.
3. Claim the ring: one `UPDATE` from `waiting` to `ringing`, committed with `synchronous = FULL`. The claim also replaces the problem. It writes `sound-unplayable` when the bell that ships with Genta stands in, and clears the problem otherwise.
4. Play, then record `rang`, `failed`, or `interrupted`. No interrupt may fall between the claim and that record without the record being written. Nothing is tried twice after the claim.

After each ring of the minute had its turn, Genta waits two seconds and tries the ones that still wait, while the clock shows the minute. So a bell that cannot play does not silence another bell in its minute, and each of them carries its own problem.

When a look finds that no bell is being rung, every `ringing` ring becomes `interrupted`. The first look after a start does this for a bell that the last run died in. A later look does it for a bell whose end could not be written to the database, even when the sound did play to its end.

## Publishing

`publish` copies a schedule into the live week. It first catches up under the old week, then replaces the week, in one transaction. So a publish changes only the minutes that have not begun. A publish at 06:45:20 does not ring the 06:45 bell again, and a bell that moved from 06:45 to 07:10 rings at 07:10.

## What a screen reads

- The rings of a date, each with a status. The status adds `missed` to the states above.
- For today, the bells still to come, worked out from the live week. These are the bells after the saved position, so a bell that the engine could not record yet stays in this list. A minute that already rang is left out.
- `health`: working, or failing since when and why. It does not remember a failure that is over. A screen that wants to show one needs the last failure to be stored first.

## Limits

- A bell that rang under a wrong date does not ring when that date really comes. The record shows it as `rang`, because rule 1 allows one ring per bell and date.
- Genta sets aside one old position only. When the clock jumps by more than 31 days twice, such as from 2026 to 2009 and then to 1999, the position in 2026 is lost. A jump from 2009 to 2099 uses it up too, because it passes 2026. After the return to 2026, the record can then show missed bells for minutes that had no bell at the time, or lack bells that were missed while the clock was wrong.
- Genta cannot tell a computer that was off for more than 31 days from a clock that jumped. So a long holiday can be the first of the two jumps. When the clock is set back after a holiday and a publish, days that are already recorded can show missed bells of the new week, at times that had no bell.
- Some bells between the true position and a corrected clock are not recorded in three cases. The first is a computer that was off for more than 31 days and started with a wrong date. The second is a wrong date that is corrected in steps, when the first step is longer than 31 days and still lands far from the old position. The third is a computer on which Genta ran for more than 31 days under a wrong date far from the true one, when the clock is then corrected in steps of 31 days or less.
- After a clock change and a publish, a bell that staff took out of the week can show as missed. A bell whose name or sound changed counts as another bell, so the old one can show as missed beside the new one.
- When the clock jumps by more than 31 days and returns within the minute of a bell that still waits, the bell is recorded as missed. It does not ring in the rest of that minute.
- Genta sees the clock only when it looks. When the clock is set back and then forward again between two looks, Genta does not notice. A bell whose minute came back only in that time does not ring, and nothing new is recorded for it.
- When a sound does not stop after Genta cut it, every later bell is missed until it does stop.
- The second of two bells in a minute is missed when the first one plays past the end of the minute.

## Sound

Electron's main process cannot play audio, so a hidden window plays it. [soundPlayer.ts](../apps/desktop/src/bells/soundPlayer.ts) is the whole contract between the engine and that window. Bells and previews use the same player.
