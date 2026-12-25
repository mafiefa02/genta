# Bell engine

The bell engine decides when a bell rings, plays it, and records what happened. It lives in `apps/desktop/src/bells` and has no screens. [plan.md](plan.md) has the three rules that it must keep.

## Words

- A **bell** is a time, a name, and a sound in a day plan.
- The **usual sound** is the sound of every bell that names no sound of its own. [The usual sound](#the-usual-sound) says more.
- The **usual week** is a list of bells for each weekday.
- A **row** is one date or a range of dates in the calendar, with a name. A row without bells is a **day off**. A row with bells has a week of its own.
- A **later start** is a date from which another week is the usual one.
- The **live plan** is what the engine follows: the usual week, the rows, and at most one later start. [What rings on a date](#what-rings-on-a-date) says how they meet. Saving a draft never changes the live plan. Only `publish` replaces it, and [ending a row early](#ending-a-row-early) changes its rows. That is rule 3, and it covers the usual sound too.
- A **minute** is a local date and a wall-clock time, such as `2027-01-19 06:45`. Both are stored as text, so no time zone can move them.
- A **ring** is one bell on one date. It is a row in the `ring` table, and the screens read that row.

## The record holds only what the clock has reached

The `ring` table has rows only for minutes that the clock has reached. The engine does not store the future. It works the future out from the live plan when a screen asks.

A stored future would have to be corrected after every publish and every clock change, and one missed correction would ring an old bell. With no stored future, a publish replaces the plan, and the next minute follows the new one.

## What rings on a date

`dayOn` in [calendar.ts](../apps/desktop/src/bells/calendar.ts) answers this for one date. The first of these that fits decides:

1. A day off covers the date. No bell rings.
2. A row with bells covers it. The bells of its weekday in that row ring.
3. The later start is on the date or before it. The bells of its weekday in the later week ring.
4. The bells of its weekday in the usual week ring.

The answer depends on the plan and the date, and on nothing else. Genta writes nothing when a row begins or ends, or when a later start comes. So these work without anyone at the computer, and also when it is off on that date. And a clock that runs past them by mistake makes nothing permanent.

- **Days off can overlap.** The one that ends last gives its name to the date, because its last date says how long the silence lasts.
- **Rows with bells cannot share a date.** `SaveCalendar` refuses that. A day off inside such a row is fine.
- **There is one later start at most.** It answers one need, a new timetable from a date on, and the screen has one place for it. A temporary change is a row.
- **A day off is not a muted day.** It has no bells, so nothing is recorded, nothing is `muted`, and no player opens. Ringing by hand, hearing a sound, and the volume work as on any other day. A mute on a day off records nothing, and it still holds when the day off ends early.

A row that is over stays in the live plan, and the screen does not get it. A clock that is set back can bring its dates again, and a clock that is wrong can make a row look over. Genta never removes these rows. They cost a few bytes each, or a few kilobytes with bells.

## A ring's life

| State         | Meaning                                                                                                           |
| ------------- | ----------------------------------------------------------------------------------------------------------------- |
| `waiting`     | It has made no sound. It may carry a `problem`, such as `no-speaker`.                                             |
| `withdrawn`   | The clock was set back before it, or its minute had already rung.                                                 |
| `ringing`     | Genta claimed it. The sound starts only after the claim is on disk.                                               |
| `rang`        | The sound played to its end.                                                                                      |
| `interrupted` | The sound was cut. Genta quit, the power failed, another bell took over, or the user stopped it or muted the day. |
| `failed`      | The sound could not start or finish after the claim. `problem` says why.                                          |
| `muted`       | Its minute came on a muted day, or its turn came at volume 0. It made no sound, and it never will.                |

Only a `waiting` ring can be claimed, and no claimed or `muted` ring returns to `waiting` or `withdrawn`. So a bell never rings twice, even when the power fails during a bell. The cost is one lost bell when Genta dies between the claim and the sound. That ring is recorded as `interrupted`.

A `waiting` ring whose minute has passed was **missed**. Genta works that out from the clock and never stores it, so a wrong clock cannot mark a bell as missed for good.

`withdrawn` is a state in the database only. A screen shows such a ring as missed once the clock has reached its minute, and leaves it out before that. Genta never deletes a ring.

## Late bells

A bell may ring only while the clock shows its minute. A 06:45 bell can start at 06:45:59, and it cannot start at 06:46.

- One minute covers the delays that Genta recovers from by itself: a restart, a speaker that reconnects, and a small clock correction.
- A later bell tells everyone the wrong time, and that is worse than silence. The screen shows that the bell was missed, and the user can ring it by hand.

## The loop

Genta looks at the clock at every full minute, and at least every five seconds. The same look handles a clock change, a new time zone, a wake from sleep, and a publish, so none of them needs its own event.

At each look, Genta does three things:

1. **Catches up.** For each minute since the last look, up to the current one, it writes a `waiting` ring for every bell of the live plan in that minute, or a `muted` one on a [muted day](#muting-a-day). A minute that already has rings follows the rules in [When the clock changes](#when-the-clock-changes). It goes back 31 days at most, so the bells of a day when the computer was off are recorded as missed. Each date in that gap has the bells that the plan gives it, so a day off has none to miss. The first run starts at the current minute.
2. **Warms the player** when the next minute has a bell that is not muted and the volume is not 0. It does this once for each such minute, because each call may open a window.
3. **Rings** each `waiting` ring of the current minute, in order. A bell cuts off a bell of another minute that is still playing.

The look never waits for the player, so a player that hangs cannot stop the clock. A new bell does wait until every older sound has stopped, so two bells never play at once.

The catch-up and its position are saved in one transaction. Genta reads the clock inside that transaction. An earlier reading could be older than a position that a publish has just saved, and Genta would take it for a clock that was set back.

A look that fails is logged and shown in `health`. The next look runs as usual. When a claim or the end of a bell cannot be written, the next look reports that failure too, even when another bell has taken over. `health` shows the result of the last look only, so the next look that succeeds sets it back to working, about five seconds later.

## When the clock changes

When the clock is behind the saved position, the clock was set back. Every `waiting` ring from the current minute on becomes `withdrawn`, and Genta catches up again from the current minute. The bells of those minutes were recorded under a clock that was wrong, or the clock is wrong now. Genta cannot know which, so it keeps the rings and lets none of them ring.

When Genta catches up with a minute that already has rings, there are three cases:

- **A ring of the minute was claimed or `muted`.** The minute does not ring again. Bells of the live plan that have no ring there are recorded as `withdrawn`, because they will not ring.
- **A ring of the minute is `waiting`.** The minute is already recorded, and Genta changes nothing.
- **Every ring of the minute is `withdrawn`.** The rings whose bell is in the live plan become `waiting` again. In the current minute they also lose their old `problem`, because they get a new chance. In a past minute they keep it, because it is still the only known reason. The other bells of the live plan get new rings. A ring whose bell was taken out of the plan stays `withdrawn`. [Muting a day](#muting-a-day) has the exception.

A ring and a bell match when the minute, the name, and the sound are the same.

So a bell that rang does not ring again when its minute repeats, and a bell that was missed under the wrong clock gets its chance.

### Jumps of more than 31 days

A computer with an empty battery starts years in the past, often at the same date every time, until someone or the internet corrects its clock. Somebody can also set a wrong year. So when the clock jumps by more than 31 days from the saved position, in either direction, Genta sets the old position aside. It follows the new clock, because that clock is all it has.

A later jump of more than 31 days can bring the clock back to within 31 days of the position that was set aside, or past it. A wrong date is also corrected in shorter steps, or after the computer was off for some days. So a clock that is set back by 31 days or less counts as a return too, when the position that was set aside is earlier than the saved position and at most 31 days away from the new time.

In both cases, Genta goes on from the position that was set aside, as if the clock had never left. Without this rule, it would fill the last 31 days with bells of the live plan, or miss the bells that passed while the clock was wrong.

## Ringing one bell

1. Read the volume and the clock. When the minute is over, leave the ring `waiting`. It was missed. At volume 0, record the ring as `muted` and go on to the next ring of the minute. [Volume 0](#volume-0) says more.
2. Ask the player for the sound with `ready`. When the file is missing or damaged, close its window and use the bell that ships with Genta. When nothing can play, note the problem on the ring and go on to the next ring of the minute.
3. Do step 1 again, because the player can take seconds to get ready.
4. Claim the ring: one `UPDATE` from `waiting` to `ringing`, committed with `synchronous = FULL`. The claim also replaces the problem. It writes `sound-unplayable` when the bell that ships with Genta stands in, and clears the problem otherwise.
5. Play, then record `rang`, `failed`, or `interrupted`. No interrupt may fall between the claim and that record without the record being written. Nothing is tried twice after the claim.

When some rings of the minute still wait after each had its turn, Genta waits two seconds and tries those again, while the clock shows the minute. So a bell that cannot play does not silence another bell in its minute, and each of them carries its own problem.

When a look finds that nothing has its turn to play, every `ringing` ring becomes `interrupted`. The first look after a start does this for a bell that the last run died in. A later look does it for a bell whose end could not be written to the database, even when the sound did play to its end.

## Muting a day

`setMuted` mutes the date that the clock shows. The database keeps that date in `muted_on`. A bell whose minute comes on that date is recorded as `muted` instead of `waiting`, so Genta cannot claim it.

- Like a publish, a mute first catches up. A bell that was missed before the mute stays missed.
- Bells of the current minute that still wait become `muted` at once. A scheduled bell that is ringing is cut and recorded as `interrupted`. A bell that was rung by hand plays on.
- An unmute lets later bells ring. A bell that was already recorded as `muted` stays so.
- The mute ends with its date, because the next day has another date. A mute for a past date changes nothing. It survives a restart. When the computer is off for the rest of the day, the next start records the bells of that day as `muted`.
- **A publish on a muted day** changes the bells, not the mute. The new bells of that day are muted too.
- **A clock that is set to a later day** leaves the mute where it was. The bells of the later day ring. When the clock comes back to the muted date, the day is still muted.
- **A clock that is set to an earlier day** drops the mute. A screen can mute only today, so a mute for a date that is still to come means that the clock was wrong then or is wrong now. The mute would silence that whole day, and no screen would show it before. Genta drops it in the same transaction as the catch-up. Bells that were already recorded as `muted` stay so.
- **A clock that is set back within the muted day** changes nothing for a `muted` ring. A `withdrawn` ring becomes `muted` when its minute comes again. In a past minute it becomes `waiting` as on any other day, so it still shows as missed.

## Volume 0

At volume 0, nobody can hear a bell. So a bell whose turn comes at volume 0 makes no sound, opens no window, and is recorded as `muted`. This is one `UPDATE` from `waiting` to `muted`, so the ring can never be claimed, not even when its minute comes again.

- Genta reads the volume when the turn of the bell comes, and again when the player is ready. A bell that is still to come rings when the user turns the volume up in time.
- Volume 0 changes only bells that get their turn. A bell that passed while the computer was off is missed.
- A sound that already plays goes on at its old volume, as with every change of the volume. A bell that comes due at volume 0 still takes the turn, so it cuts a bell of an earlier minute or a sound by hand.
- Volume 0 has no end date. It stays until the user changes it.

## Ringing by hand

`ringNow` plays the live usual sound. When that file is missing or damaged, the bell that ships with Genta stands in. The sound is no bell of the live plan, so it reads and writes no ring, and it works on a muted day.

It takes its turn like a minute with bells does. One permit covers both, so two sounds never play at once. A bell that is due takes the turn away, and waits until the sound by hand has stopped. `ringNow` never takes the turn from anything. While a minute still has its turn, or another sound by hand plays, it does nothing. It also does nothing at volume 0, and opens no window.

`stop` ends the turn and waits until the sound has stopped. A scheduled bell is recorded as `interrupted`. When its minute has another bell that still waits, the next look rings that one, at most five seconds later.

### Hearing a sound

`hear` plays one sound for a person who chooses one. It takes its turn as `ringNow` does, so a bell that is due cuts it, `stop` ends it, and nothing records it. Three things differ:

- Nothing stands in for a file that cannot play. The person would hear another sound than the one they are about to choose.
- `hear` ends an older sound that is only heard, waits until that one is silent, and then takes the turn if it is still free. It never ends a bell.
- `stopHearing` ends only what `hear` started. A page can send it when a list closes, even if a bell took the turn a moment before.

## The usual sound

A schedule has one usual sound for all its bells, also for those of its rows and its later start. In a day plan, the `sound` of a bell has three meanings:

| `sound`      | The bell plays                                               |
| ------------ | ------------------------------------------------------------ |
| `null`       | The usual sound.                                             |
| `":shipped"` | The bell that ships with Genta, whatever the usual sound is. |
| A file name  | That file from Genta's sounds folder.                        |

No file can have the name `:shipped`, because a `SoundFile` has no colon.

`publish` works out the sound of every bell once, with `toRingingPlan`. The live plan then names only a file, or `null` for the bell that ships with Genta. So a ring, a claim, and a clock change know nothing of a usual sound.

The `engine` row keeps the live plan in six columns, and one `UPDATE` writes them all:

| Column               | Holds                                                                                             |
| -------------------- | ------------------------------------------------------------------------------------------------- |
| `live_week`          | The usual week that rings, with the sound of every bell worked out.                               |
| `live_calendar`      | The rows and the later start that ring, also with every sound worked out.                         |
| `published_week`     | The usual week as the user edited it. The screen shows it, and `DiscardDraft` returns to it.      |
| `published_calendar` | The rows and the later start as the user edited them, with the names of the rows.                 |
| `usual_sound`        | The usual sound that is live. `ringNow` plays it.                                                 |
| `ended_row`          | The row that somebody [ended early](#ending-a-row-early), as it was before. It is `null` if none. |

A database from before the usual sound rings as it did. Its bells without a sound had the bell that ships with Genta, and its usual sound starts as that bell. The migration copies `live_week` into `published_week` and changes nothing else. A database from before the calendar gets a calendar without rows and without a later start, so its one week rings on every date.

A publish with another usual sound gives every bell without its own sound another one. For the record, such a bell is another bell, just like a bell with a new name.

## Publishing

`publish` copies a schedule into the live plan: its week, its usual sound, and its calendar. It first catches up under the old plan, then replaces the plan, in one transaction. So a publish changes only the minutes that have not begun. A publish at 06:45:20 does not ring the 06:45 bell again, and a bell that moved from 06:45 to 07:10 rings at 07:10.

A publish keeps the dates before today of the live rows that the draft leaves out. A row that has begun ends yesterday, and a row that is over stays as it is. Without that, a clock that is set back over a past day off would find usual bells there and record them as missed. The draft gets the same rows, so it equals the live plan after a publish.

### When the plan changes what today is

- **Today becomes a day off.** The bells that rang or were missed before the publish stay in the record. The later ones never get a ring, so none is shown as missed. A bell of the minute of the publish still rings, and a sound that plays goes on.
- **Today stops being a day off.** The later bells of today ring. The bells that would have been due before the publish are not recorded, because nobody was to hear them.
- **A later start has the date of the publish, or an earlier one.** The new week rings from the next minute on. The bells of the old week that had their minute today stay in the record.
- **The computer was off, and somebody publishes right after the start.** The days in between are recorded under the old plan first. A publish never rewrites what was recorded.

### When the clock crosses a border in the plan

- **At midnight**, the next minute belongs to the next date, so its bells come from what that date is. A 00:00 bell after a day off rings, and Genta warms the player for it on the day off. A bell of 23:59 plays to its end into a day off.
- **The clock is set back over the first day of a row.** Each minute that comes again gets the bells of its own date: usual bells before the row, and the row's bells in it. The rules in [When the clock changes](#when-the-clock-changes) apply as always, so what rang does not ring again.
- **The clock is set forward past a later start.** Genta catches up date by date, with the old week before the start and the new week from it on. When the clock is set back, the old week rings again until the start really comes.
- **The computer is off on the date of a later start.** The next start records the bells of the old week before it and of the new week after it, and goes on with the new one.

## Ending a row early

`endRow` ends a row that covers today. It takes effect at once, without a publish. It does not break rule 3: a person presses a button with the name of what ends, so the press itself makes it live. It changes that one row and nothing else, and the edits in the draft keep waiting.

- Like a publish, it first catches up under the old plan. The next minute follows the changed one.
- The row keeps its dates before today. A row that began today goes away.
- The draft loses the same dates of the row, or the next publish would bring them back. If the user has a waiting edit of that very row, it is lost too.
- `undoEnd` brings back the row as it was, in the live plan and in the draft. It first catches up too. A bell that rang in between stays in the record.
- There is one way back, for the last row that ended. It survives a restart. It is gone after a publish, and when the last date of the row is over.
- `undoEnd` refuses when a row with bells in the draft has one of the same dates by now, because the draft would then have two.

## What a screen reads

- The rings of a date, each with a status. The status adds `missed` to the states above.
- For today, the bells still to come, worked out from the live plan. These are the bells after the saved position, so a bell that the engine could not record yet stays in this list. A minute that already rang is left out.
- `overview`: the same rings and bells for today, the next bell, the live plan as the user edited it, the row that `undoEnd` can bring back, the mute, and the volume, at one reading of the clock. It never writes. It looks 366 days ahead for the next bell, and it works out one date at a time until it finds one.
- `health`: working, or failing since when and why. It does not remember a failure that is over. A screen that wants to show one needs the last failure to be stored first.
- `reachedBefore`: the position at the start, before the first look moved it. A reader can tell the rings of the last run from new ones.

## Limits

- A bell that rang under a wrong date does not ring when that date really comes. The record shows it as `rang`, because rule 1 allows one ring per bell and date.
- Genta sets aside one old position only. When the clock jumps by more than 31 days twice, such as from 2026 to 2009 and then to 1999, the position in 2026 is lost. A jump from 2009 to 2099 uses it up too, because it passes 2026. After the return to 2026, the record can then show missed bells for minutes that had no bell at the time, or lack bells that were missed while the clock was wrong.
- Genta cannot tell a computer that was off for more than 31 days from a clock that jumped. So a long holiday can be the first of the two jumps. When the clock is set back after a holiday and a publish, days that are already recorded can show missed bells of the new week, at times that had no bell.
- Some bells between the true position and a corrected clock are not recorded in three cases. The first is a computer that was off for more than 31 days and started with a wrong date. The second is a wrong date that is corrected in steps, when the first step is longer than 31 days and still lands far from the old position. The third is a computer on which Genta ran for more than 31 days under a wrong date far from the true one, when the clock is then corrected in steps of 31 days or less.
- After a clock change, a bell that the user took out of the plan can show as missed, also on a date that is a day off by now. A publish can take a bell out, and so can `endRow` and `undoEnd`. A bell whose name or sound changed counts as another bell, so the old one can show as missed beside the new one.
- A publish can change what a past date was. It does so when it changes the usual week, or the dates or the bells of a row that has begun. A new row or a new later start that begins before today does so too. `undoEnd` does it for the past dates on which the row was gone. The record keeps what is in it. But when the clock is then set back over such a date, the date gets the bells of the new plan. Bells that it did not have can then show as missed, or ring when their minute comes again. The same holds for the minutes of today that are over, such as this morning when today stops being a day off.
- An edit and an early end count as made on the date that the clock shows. When the clock is wrongly past a later start and the user edits the usual week, the edit replaces the later week too, and rings at once after the publish.
- Genta looks 366 days ahead for the next bell. Behind a longer silence, it names none. The bells ring all the same.
- When the clock jumps by more than 31 days and returns within the minute of a bell that still waits, the bell is recorded as missed. It does not ring in the rest of that minute.
- Genta sees the clock only when it looks. When the clock is set back and then forward again between two looks, Genta does not notice. A bell whose minute came back only in that time does not ring, and nothing new is recorded for it.
- When a sound does not stop after Genta cut it, every later bell is missed until it does stop.
- Genta remembers one muted date. After a mute on Tuesday, a clock that is set back to a muted Monday finds a Monday that is not muted.
- A mute under a wrong date does not reach the true date. The bells of the true date ring.
- A mute under a wrong later date can silence that date when it really comes. Genta drops the mute only when it sees the clock on an earlier date first. It never does when somebody corrects the clock only after that date has begun, or when Genta is off from before the correction until that date. The day then counts as muted until the user unmutes it, and the screen shows that.
- A mute under the true date is lost when the clock is set to an earlier date, even for a few seconds. When the clock comes back to the muted date, the later bells of that day ring. Genta cannot know which of the two dates was wrong, and a day that is silent without a sign is worse.
- When the clock was wrongly ahead on a muted day, the bells up to that time are recorded as `muted`. They stay silent after the correction, even when the user unmutes the day. The same holds for a bell that came due at volume 0 under a wrong clock.
- When the clock is set back over a minute with a `muted` ring, and a publish then adds a bell to that minute, the new bell does not ring. It shows as missed, not as muted.
- The second of two bells in a minute is missed when the first one plays past the end of the minute.

## Sound

Electron's main process cannot play audio, so a hidden window plays it. [soundPlayer.ts](../apps/desktop/src/bells/soundPlayer.ts) is the whole contract between the engine and that window. Bells and previews use the same player.

[soundFolder.ts](../apps/desktop/src/sound/soundFolder.ts) keeps the sounds that a person brought in, as files in the folder `sounds` beside the database. The database holds no list of them. [screens.md](screens.md#sounds) says what Genta takes and how it names a file.

Genta has its own volume, from 0 to 100, on top of the volume of Windows. The database keeps it. Genta reads it when a sound starts, so a change does not reach a sound that already plays.

## The speaker

Only a page can ask Chromium for the list of speakers, so every look for the speaker opens a hidden window and closes it again. [speakerWatch.ts](../apps/desktop/src/bells/speakerWatch.ts) keeps the answer as `present`, `absent`, or `unknown`. It learns in two ways:

- **From the bells.** The warm-up in the minute before a bell, every attempt to ready a sound, and the end of a sound all tell whether a speaker is there. These windows open anyway.
- **On its own, while someone asks.** The engine answers `speaker` at once with what it knows. When that is old, it also looks in the background. A `present` is old after one minute. An `absent` or `unknown` is old after ten seconds, because someone may be connecting the speaker right now. It never looks while a sound plays. The answer is `present` then, because a sound that plays proves a speaker.

An answer that is one more minute older becomes `unknown`. After a sound, the time counts from its end, also when the sound was cut. Nobody asks while no window is open, so Genta in the tray looks only for its bells.

`knownSpeaker` gives the same answer and never looks. [Warnings without a window](warnings.md) come from it.

A look costs a window of about 22 MB for a moment. The first look after a start also starts Chromium's audio and video capture services. They take about 23 MB and stay until Genta quits. The first bell of the day starts them too, so an open screen only brings that cost forward. On a day without bells, the open screen adds it. PR #3 has the measurements.
