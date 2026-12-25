---
name: verify-bell-engine
description: Model-check Genta's bell engine (catching up, clock changes, claiming a ring, crashes, publishing, the calendar with its days off, other bells, and later start, ending a row early, muting a day, volume 0, ringing by hand, and Stop) against the rules in docs/plan.md. Use after any change to apps/desktop/src/bells/ringRecord.ts or bellEngine.ts, to dayOn, bellsBetween, endRow, or withHistory in calendar.ts, to the engine or ring table in database.ts, or to the design in docs/bell-engine.md, and before you decide that a missing, extra, or repeated bell cannot happen.
---

# Verify the bell engine

**The rules.** A bell never rings twice, and a muted bell never rings. A bell that did not ring is recorded, with a true reason. Editing changes nothing that rings until the user makes it live, with a publish, by ending a row early, or by bringing that row back.
**The harm if one breaks.** People hear a bell twice, or hear one on a day that they muted, or miss one and nobody can see that it was missed. Or they hear a bell on a day off, or the record accuses Genta of a missed bell on a day that had none.

`specs/BellEngine.tla` is a TLA+ model of the engine. TLC, the TLA+ model checker, tries every order of clock changes, sleeps, crashes, publishes, rows that end early and come back, mutes, volume changes to and from 0, rings by hand, stops, speaker failures, and engine steps, within the bounds in each `.cfg`. The tests in `bellEngine.test.ts` try only the orders that someone wrote down.

The model is written by hand. It does not read the code, so a change to the code never makes the check fail by itself. You have to bring the change into the model first.

## Decide whether your change touches the model

It does if it changes a row of the coverage table below. That means what a look writes or deletes, which position it goes on from, what one transaction holds, when a ring is claimed or becomes `muted`, what ends a turn, which bells a date has, or what `publish`, `endRow`, `undoEnd`, and `setMuted` do.

```sh
git diff 35a24c1 -- apps/desktop/src/bells/ringRecord.ts apps/desktop/src/bells/bellEngine.ts apps/desktop/src/bells/calendar.ts apps/desktop/src/bells/database.ts docs/bell-engine.md
```

**The model was last confirmed against the code at commit `35a24c1`.** Move this commit forward, here and in the command, only after you have checked that the table and the model describe the code at the new commit.

## Run it

```sh
specs/check.sh            # every config, about 15 minutes
specs/check.sh 'break-*'  # some configs, by name or glob
```

It needs Java 11 or later. It downloads `tla2tools.jar` 1.7.4 once into `~/.cache/genta-tla/` and checks its SHA-256. Two configs run at a time, each with 512 MB of memory, one worker, and a temporary folder of its own, so TLC finds the same trace every time.

Each `.cfg` says on its `EXPECT:` line whether its run must pass or which rule it must break. The script exits non-zero when a run ends in another way, and prints the trace. A `break-*` config that passes is a failure too, because the check can no longer see that bug.

Read every trace with the pstack `/statechart` skill. It retells the shortest path to a broken rule in plain words. For a passing config that is small enough, it draws how the engine moves between states.

## What is checked

| Rule                            | It says                                                                                                                                                                                                                                                                             |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NeverTwice`                    | Rule 1. No ring makes a second sound, on any kind of date.                                                                                                                                                                                                                          |
| `NeverTwiceUnderANewName`       | Rule 1, for a bell that a publish renamed. The minute does not sound under both names. In the configs with a calendar, a minute that rang as a usual one does not ring again as a minute of a stretch, and the other way round.                                                     |
| `MutedNeverSounds`              | Rule 1. A ring that was ever recorded as `muted`, by a muted day or by volume 0, makes no sound, before that or after it, whatever happens to the clock, the week, the mute, the volume, or Genta.                                                                                  |
| `MutedNeverSoundsUnderANewName` | The same, for a bell that a publish renamed.                                                                                                                                                                                                                                        |
| `SilentWhenMuted`               | Rule 1. Once a mute has done its work, no bell of that day rings until the user unmutes it or mutes another day, or Genta sees the clock on an earlier date.                                                                                                                        |
| `ClaimedBeforeSound`            | Rule 1. While a sound plays, its claim is on disk.                                                                                                                                                                                                                                  |
| `Recorded`                      | Rule 2, by the clock that Windows shows. Each bell that was due in the last 31 days has a row. A later start and a row begin on their dates by themselves, also when Genta was off, so their bells are due from then on.                                                            |
| `OnlyDueBellsRecorded`          | Rule 2, the other way round. Genta writes a row, or gives a withdrawn one its chance again, only for a bell that the user made live for that minute, once the clock has reached it. So a day off, or a silent minute of a stretch, never gets a missed bell.                        |
| `MutedMeansMuted`               | Rule 2. A ring says `muted` only for one of two reasons. The clock showed or passed its minute while the user had that day muted. Or the volume was 0 during the bell's turn, while the clock showed its minute.                                                                    |
| `MissedStaysMissed`             | Rule 2. A ring that is already recorded becomes `muted` only while the clock shows its minute, or by the write that follows a reading of volume 0. So a missed bell keeps its true reason.                                                                                          |
| `SoundIsHeard`                  | Rule 2. A bell that sounds, and later says `rang`, had a volume above 0 during its turn, while the clock showed its minute.                                                                                                                                                         |
| `MutedOnlyOnItsDay`             | Once the clock is right, only a true day on which the user muted is muted. It holds when Genta sees an earlier date before the date of a wrong mute really comes. Two `limit-*` configs show the other cases.                                                                       |
| `MutedDayStaysSilent`           | The price of dropping a mute for a later date. A mute under the true date lasts for that whole day, unless the user unmutes it or the clock shows an earlier date.                                                                                                                  |
| `NothingForgotten`              | Rule 2, by the true time. Once the clock is right, each bell that was due while the clock was right has a row, even when the clock was wrong in between.                                                                                                                            |
| `NoRealBellLost`                | Rule 2, by the true time, for a plan that does not change. Each bell of the last 31 days has a row, even when the clock was wrong at the time of the bell.                                                                                                                          |
| `NoRealBellLostEarly`           | The same, for as long as the true time is within 31 days of the first look.                                                                                                                                                                                                         |
| `NothingInvented`               | After an empty battery, the record names no bell that was not due.                                                                                                                                                                                                                  |
| `NothingAddedToThePast`         | The same for the minutes before the one on the clock, whether the clock is right or not. Only `limit-*` configs use it, and all of them break it. `NothingAddedToTheFirstDay` is the same for a past date alone.                                                                    |
| `GetsItsChance`                 | A due bell whose minute is on the clock can still ring, unless its minute already rang or was muted.                                                                                                                                                                                |
| `OnlyPublishedBellsRing`        | Rule 3. Genta claims only bells that were due by what the user made live: a publish, an early end, or a row that came back. A saved draft, a later start that has not come, and a row that has not begun ring nothing. A mute, an unmute, and the volume change nothing about that. |
| `NothingWaitsUnasked`           | Rule 3. While the user has saved nothing since the last publish, the draft equals the live plan. So the next publish does not bring back a row that ended early, and does not end one that came back.                                                                               |

A bell is **due** in a minute when the user has made it live for that minute at the moment when the clock reaches it. A publish, an `endRow`, and an `undoEnd` make something live. The date of the minute decides which bells those are, so nothing is due on a day off. Three cases need care:

- A minute that comes again after the clock was set back is due again, under the plan that is live by then.
- When a jump forward passes a minute that Genta already caught up with, or lands on the position that was set aside, that minute is not due again.
- A clock change that is undone before Genta looks does not count, because Genta cannot see it.

The rules about the record look only at moments when Genta has caught up with the clock.

A sound by hand has no ring, so no rule speaks about it. The model has it because it takes the turn: a due bell has to cut it, and it delays the look that closes a `ringing` ring.

## The configs

| Configs   | Expect | What they show                                                                                                               |
| --------- | ------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `built-*` | pass   | What the engine keeps.                                                                                                       |
| `break-*` | fails  | Deliberate bugs, at least one for each rule. Those that start with "An old hole" bring back a hole that the engine once had. |
| `limit-*` | fails  | Known limits. The next section lists them.                                                                                   |
| `can-*`   | fails  | Not rules. They prove that the model reaches the cases that matter.                                                          |

The first line of each `.cfg` says what it is about.

### The known limits

These configs expect a failure that the engine accepts. "Limits" in `docs/bell-engine.md` lists all of them. Two of its limits have no config. One is the second bell of a minute that is missed because the first one plays too long: the model has no time inside a minute, and the bell is still recorded. The other is the search for the next bell, which ends after 366 days and changes no ring. Many of the others need a jump of more than 31 days, and the engine takes no further changes for those.

| Config                               | What goes wrong                                                                                                                           |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `limit-rang-on-wrong-day`            | A bell that rang under a wrong date is silent on the true one.                                                                            |
| `limit-removed-bell-shows`           | After a clock change and a publish, the record can name a bell that was not due.                                                          |
| `limit-silent-after-far-jump`        | The clock jumps far and returns within the minute of a waiting bell. The bell is recorded, and it stays silent.                           |
| `limit-far-jumps-lose-a-bell`        | Two far jumps in a row, and a missed bell has no row.                                                                                     |
| `limit-far-jumps-invent-a-bell`      | Two far jumps in a row, and the record names a bell that never was.                                                                       |
| `limit-long-gap-and-wrong-date`      | The computer was off for more than 31 days and starts with a wrong date. A missed bell has no row.                                        |
| `limit-first-step-lands-far`         | A wrong date is corrected in steps. The first step is longer than 31 days and lands far from the old position. A missed bell has no row.  |
| `limit-wrong-date-for-long`          | Genta runs for more than 31 days under a far wrong date, and short steps correct it. Missed bells have no row.                            |
| `limit-holiday-then-far-set-back`    | A gap of more than 31 days, a publish, and a clock set far back. A recorded minute gets a missed bell of the new week.                    |
| `limit-holiday-then-short-set-back`  | The same with a set-back of 31 days or less that lands within 31 days of the position before the gap.                                     |
| `limit-unseen-set-back`              | The clock went back and forth again before Genta looked, and Genta cannot see that.                                                       |
| `limit-mute-ahead-of-time`           | The clock is ahead on a muted day. After the correction and an unmute, the bells up to that time stay silent.                             |
| `limit-mute-ends-with-wrong-date`    | The user mutes under a wrong date. After the correction, the bells of the true date ring.                                                 |
| `limit-mute-lost-behind`             | The user mutes under the true date, and the clock shows an earlier date for a moment. The later bells of the muted day ring.              |
| `limit-volume-zero-ahead-of-time`    | A bell comes due at volume 0 while the clock is ahead. After the correction it stays silent, also when the volume is up again.            |
| `limit-mute-corrected-late`          | The user mutes under a wrong later date, and the clock is corrected only after that date has really begun. The rest of that day is muted. |
| `limit-mute-corrected-unseen`        | The user mutes under a wrong later date. The clock is corrected, and that date begins before Genta looks. The day is muted.               |
| `limit-new-bell-in-muted-minute`     | A publish adds a bell to a muted minute, and the minute comes again. The new bell shows as missed and not as muted.                       |
| `limit-sound-never-stops`            | A sound goes on after Genta cut it, and a later bell is missed behind it. The bell is recorded.                                           |
| `limit-new-week-changes-the-past`    | A publish changes the usual week. The clock is set back over a past date, and the record there names a bell of the new week.              |
| `limit-new-dates-change-the-past`    | The same, when the publish moves a row that has begun.                                                                                    |
| `limit-added-row-changes-the-past`   | The same, when the publish adds a row that begins on a past date.                                                                         |
| `limit-added-start-changes-the-past` | The same, when the publish adds a later start on a past date.                                                                             |
| `limit-undo-changes-the-past`        | A row comes back on a later date. The clock is set back over a date without the row, and the record there names a bell of the row.        |
| `limit-morning-of-an-ended-day-off`  | A day off ends early, and the clock is set back to that morning. Its usual bells are recorded.                                            |
| `limit-removed-bell-on-a-day-off`    | A bell is recorded while the clock is ahead, and a publish makes that date a day off. The bell shows as missed on it.                     |
| `limit-undo-leaves-a-missed-bell`    | The same without a publish. A day off ends early and comes back, and the clock was ahead in between.                                      |
| `limit-end-under-wrong-date`         | A row ends early while the clock is ahead. After the correction, it still covers the true date.                                           |
| `limit-edit-behind-a-wrong-start`    | The clock is wrongly past a later start, and the user edits the usual week. The edit rings before the start has really come.              |

### Why a catch-up skips a minute that has a waiting ring

`can-meet-waiting-minute` shows that `recordBells` needs its `continue`. After a gap of more than 31 days, a position stays set aside. When the clock is then set back, the catch-up can go over minutes that are already recorded. The `continue` keeps the new week from adding a missed bell to a minute that has a waiting ring. It cannot protect a minute that had no bell, which is what the two `limit-holiday-*` configs show. No rule notices when the line is gone, so do not remove it because the check still passes.

## Coverage

One action is one transaction, one statement, or one step of the player.

| Model                                           | Code                                                                                                                                                                                                                                                                                                                                              |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Look`, `LookAt`                                | `look` in `bellEngine.ts`: `interruptRinging` when the `oneSound` permit is free, then `catchUp`                                                                                                                                                                                                                                                  |
| `CaughtUp`, `CatchUp`                           | `catchUp` in `ringRecord.ts`, one transaction                                                                                                                                                                                                                                                                                                     |
| `JumpedFar`, `HasReturned`, `After`, `ReturnTo` | `jumpedFar`, `hasReturned`, `after`, and `returnTo` in `catchUp`                                                                                                                                                                                                                                                                                  |
| `Withdrawn`                                     | The `UPDATE` to `withdrawn` in `catchUp`                                                                                                                                                                                                                                                                                                          |
| `RecordBells`, `MutedOn`                        | `recordBells` in `ringRecord.ts`, with `muted_on`                                                                                                                                                                                                                                                                                                 |
| `MuteAt`, `MuteAfter`                           | `muteAt` in `ringRecord.ts`, and `muted_on` in the `UPDATE` that saves the position in `catchUp`                                                                                                                                                                                                                                                  |
| `Publish`                                       | `publish` in `ringRecord.ts`, one transaction. It writes the merged rows to the live plan and to the draft, and forgets `ended_row`. The usual sound goes live in the same `UPDATE`. A bell that gets another sound by it is a renamed bell in the model.                                                                                         |
| `EndRow`                                        | `endRow` in `ringRecord.ts`, one transaction: `catchUp`, `changeRows` for the live rows and those of the draft, and `ended_row`                                                                                                                                                                                                                   |
| `UndoEnd`                                       | `undoEnd` in `ringRecord.ts`, one transaction. When `overlapOf` finds two rows with bells on a date of the draft, the transaction rolls back, so the model takes no step.                                                                                                                                                                         |
| `SetMuted`                                      | `setMuted` in `ringRecord.ts`, one transaction, for a mute and an unmute                                                                                                                                                                                                                                                                          |
| `CutForMute`                                    | `Fiber.interrupt(current.fiber)` in `setMuted` of `bellEngine.ts`. It comes after the transaction, so a crash can fall between them. When no bell can be claimed in between, `SetMuted` holds both.                                                                                                                                               |
| `Stop`                                          | `stop` in `bellEngine.ts`, with the `settle` of the bell that it cuts. The other bells of the minute wait for the next look.                                                                                                                                                                                                                      |
| `RingNow`, `HandEnds`                           | `startByHand` and `ringByHand` in `bellEngine.ts`, for `ringNow` and `hear`. `hear` first ends an older sound that is only heard, which is a `Stop` before a `RingNow`. The model starts a sound by hand whenever no bell is in hand. The code waits until the turn of the minute is over, so the model tries more orders than the code can take. |
| `SaveDraft`, `Edits`                            | `saveDayPlan`, `saveSchedule`, `saveWeekPlan`, and `saveCalendar` in `schedules.ts`, and `saveWeek` in `screen.ts`, which drops a later start that has come. The user can save any plan of the config.                                                                                                                                            |
| `BellsOn`, `LiveBells`                          | `dayOn` and `bellsBetween` in `calendar.ts`, with `live_week` and `live_calendar`                                                                                                                                                                                                                                                                 |
| `EndBefore`, `EndIn`, `WithHistory`             | `endBefore`, `endRow`, and `withHistory` in `calendar.ts`                                                                                                                                                                                                                                                                                         |
| `Pick`                                          | `startRinging` and the loop of `ringMinute` in `bellEngine.ts`. The step holds the interrupt of the older bell, its `settle`, and the release of the `oneSound` permit. The older sound can be one by hand. While a new bell waits for the permit, `Pick` has not happened yet.                                                                   |
| `SetVolume`                                     | `setVolume` in `ringRecord.ts`. The model knows only whether the volume is 0.                                                                                                                                                                                                                                                                     |
| `Ready`, `LeaveWaiting`, `FindVolumeZero`       | `ringBell`: `audibleVolume`, `prepare`, then `audibleVolume` again. One step stands for either reading, because the first one changes nothing when the bell may ring.                                                                                                                                                                             |
| `MuteRing`                                      | `mute` in `ringRecord.ts`, which `audibleVolume` calls. It is a step of its own, so the volume and the clock can change before it.                                                                                                                                                                                                                |
| `Claim`                                         | `claim` in `ringRecord.ts`                                                                                                                                                                                                                                                                                                                        |
| `Play`, `PlayEnds`                              | `play` and `settle` in `ringBell`. A `settle` that fails leaves the row at `ringing`.                                                                                                                                                                                                                                                             |
| `CrashAndRestart`                               | The process dies. Only the disk is left. `PRAGMA synchronous = FULL` in `database.ts` is why a claim survives.                                                                                                                                                                                                                                    |
| `Tick`, `SetClock`                              | What `LocalClock.minute` returns. A new time zone is a `SetClock`. A sleep is several `Tick` steps with no other step between them.                                                                                                                                                                                                               |

## Read an unexpected failure

1. Retell the trace as steps in the words of the engine, such as "a look records 06:45, the clock goes back, then a publish lands".
2. Find each step in the coverage table and open that code.
3. If the code can take those steps in that order, the bug is real. Write the steps as a test in `bellEngine.test.ts`, where `setWallClock` moves the clock, and run it. Report the bug. Do not weaken a rule or the model until it passes.
4. If the code cannot take one of the steps, the model is wrong. Fix the model, and say what you changed.

`ring` and `due` can hold a bell from an earlier pass of the same minute, so follow `clock`, `position`, and `returnTo` first.

## Bring a changed engine into the model

`Promised` says what a date has for the rules, and `BellsOn` says it for the engine. Keep them apart, or a mistake in one hides in the other.

An `ACTION_CONSTRAINT` only stops TLC from going on. TLC still checks the rules in the first state behind it. When a rule holds only under an assumption, put the assumption into a spec, as `SeenBeforeThatDateSpec` does. Read the trace of a new `limit-*` or `break-*` config before you trust it, because a shorter way to break the same rule can hide the one that you mean.

1. Change the actions that the coverage table names. Keep one transaction as one action.
2. If the change removes a safeguard, add a value of `Bug` that removes it in the model, and a `break-*` config that expects the failure. Do the same for each hole that you close.
3. Run every config. Each `break-*` config must still fail with its own rule.
4. Update the coverage table and the commit above.

## Bounds

| Configs                                      | Minutes              | Bells               | Weeks to publish                 | Clock changes | Crashes | Publishes |
| -------------------------------------------- | -------------------- | ------------------- | -------------------------------- | ------------- | ------- | --------- |
| `built-publish`                              | 4                    | 2                   | 2 chosen weeks                   | 0             | 1       | 2         |
| `built-clock`                                | 4                    | 2                   | 3 chosen weeks                   | 2             | 1       | 0         |
| `built-rules`                                | 3                    | 2                   | 2 chosen weeks                   | 2             | 1       | 1         |
| `built-renamed-bell`                         | 3                    | 1 bell with 2 names | 2 chosen weeks                   | 2             | 1       | 1         |
| `built-true-time`                            | 3                    | 1                   | every week                       | 2             | 1       | 1         |
| `built-battery`                              | 7, with a limit of 2 | 1                   | every week with one ring at most | 2             | 0       | 1         |
| `built-long-jumps`, `built-long-jumps-awake` | 6, with a limit of 2 | 1                   | every week with one ring at most | 2             | 0       | 0         |
| `built-correction-in-steps`                  | 6, with a limit of 2 | 1                   | every week with one ring at most | 3             | 0       | 0         |

These configs have a mute, a sound by hand, or both. A day has two minutes, so midnight falls between the second and the third. Only in `built-mute-within-a-day` does a day have three. Unless the table says otherwise, the user mutes and unmutes as often as they like. Where the table says that there are sounds by hand, the user also rings by hand and presses **Stop** as often as they like.

| Configs                       | Minutes              | Bells               | Weeks to publish                   | Clock changes | Crashes | Publishes | Mutes         | Sounds by hand |
| ----------------------------- | -------------------- | ------------------- | ---------------------------------- | ------------- | ------- | --------- | ------------- | -------------- |
| `built-mute-midnight`         | 4                    | 2                   | 3 chosen weeks                     | 0             | 1       | 0         | any           | no             |
| `built-mute-clock`            | 3                    | 1                   | a bell in every minute             | 2             | 0       | 0         | any           | no             |
| `built-mute-crash`            | 3                    | 1                   | a bell in every minute             | 1             | 1       | 0         | any           | no             |
| `built-mute-publish`          | 2, so one day        | 2                   | 2 chosen weeks, saved first        | 2             | 1       | 1         | any           | no             |
| `built-mute-draft`            | 3                    | 2                   | 2 chosen weeks, saved first        | 0             | 1       | 1         | any           | no             |
| `built-mute-renamed-bell`     | 3                    | 1 bell with 2 names | 2 chosen weeks                     | 1             | 0       | 1         | any           | no             |
| `built-mute-long-jumps`       | 4, with a limit of 2 | 1                   | every week with one ring at most   | 2             | 0       | 0         | one day, once | no             |
| `built-by-hand`               | 3                    | 2                   | 2 chosen weeks                     | 1             | 1       | 1         | none          | yes            |
| `built-by-hand-and-mute`      | 3                    | 2                   | 2 chosen weeks                     | 0             | 1       | 0         | any           | yes            |
| `built-mute-within-a-day`     | 3, so one day        | 1                   | every week                         | 2             | 0       | 0         | any           | no             |
| `built-mute-wrong-date`       | 4                    | 1                   | one bell, at the end of either day | 2             | 0       | 0         | one day, once | no             |
| `built-mute-wrong-date-crash` | 4                    | 1                   | one bell, at the end of either day | 2             | 1       | 0         | one day, once | no             |
| `built-mute-true-date`        | 4                    | 1                   | one bell, at the end of either day | 2             | 1       | 0         | one day, once | no             |

The two `built-mute-wrong-date*` configs assume that a mute for a later date is over before that date really comes. `built-mute-true-date` assumes that the user mutes under the true date, never unmutes, and that the clock shows no earlier date.

In these configs, the user turns the volume to 0 and up again as often as they like, at any step. In all other `built-*` configs the volume stays above 0.

| Configs                        | Minutes              | Bells               | Weeks to publish                 | Clock changes | Crashes | Publishes | Mutes | Sounds by hand |
| ------------------------------ | -------------------- | ------------------- | -------------------------------- | ------------- | ------- | --------- | ----- | -------------- |
| `built-volume`                 | 4                    | 2                   | 3 chosen weeks                   | 0             | 1       | 0         | none  | no             |
| `built-volume-clock`           | 3                    | 2                   | 2 chosen weeks                   | 2             | 1       | 0         | none  | no             |
| `built-volume-long-jumps`      | 5, with a limit of 2 | 1                   | every week with one ring at most | 2             | 0       | 0         | none  | no             |
| `built-volume-publish`         | 3                    | 2                   | 2 chosen weeks, saved first      | 1             | 0       | 1         | none  | no             |
| `built-volume-renamed-bell`    | 3                    | 1 bell with 2 names | 2 chosen weeks                   | 1             | 0       | 1         | none  | no             |
| `built-volume-by-hand`         | 3                    | 2                   | 2 chosen weeks                   | 1             | 1       | 0         | none  | yes            |
| `built-volume-muted-day`       | 3                    | 1                   | a bell in every minute           | 1             | 0       | 0         | any   | no             |
| `built-volume-muted-day-crash` | 3                    | 1                   | a bell in every minute           | 0             | 1       | 0         | any   | no             |
| `built-volume-muted-minute`    | 3                    | 2                   | 2 chosen weeks                   | 0             | 1       | 0         | any   | no             |

These configs have a calendar. A day has two minutes, except in `built-day-off-today`, where it has four. The usual week has bell 1 in the first two minutes of every day. A row with bells has bell 2 in the second minute alone, and a later week has bell 2 in the first. "All kinds" are six plans: a day off, a stretch, a later start, a day off inside a stretch, a later start on the day before a day off, and one behind a stretch. An end is an `endRow` or an `undoEnd`, and both count together.

| Configs                     | Minutes              | Plans                                       | Clock changes | Crashes | Publishes | Ends | Also               |
| --------------------------- | -------------------- | ------------------------------------------- | ------------- | ------- | --------- | ---- | ------------------ |
| `built-calendar`            | 6                    | all kinds                                   | 0             | 1       | 0         | 0    |                    |
| `built-calendar-clock`      | 6                    | all kinds                                   | 1             | 0       | 0         | 0    |                    |
| `built-day-off-clock`       | 5                    | a day off on the second day                 | 2             | 0       | 0         | 0    |                    |
| `built-stretch-clock`       | 5                    | a stretch of the second day                 | 2             | 0       | 0         | 0    |                    |
| `built-later-start`         | 4                    | a later start on the second day             | 2             | 1       | 0         | 0    |                    |
| `built-calendar-long-jumps` | 5, with a limit of 2 | a stretch, and a later start with a day off | 2             | 0       | 0         | 0    |                    |
| `built-day-off-today`       | 5                    | a day off today, or none                    | 0             | 1       | 2         | 0    | saved first        |
| `built-calendar-draft`      | 4                    | all kinds                                   | 0             | 0       | 1         | 0    | saved first        |
| `built-calendar-publish`    | 5                    | a day off on every day, or none             | 1             | 0       | 1         | 0    |                    |
| `built-end-row-clock`       | 4                    | a stretch over every day, or none           | 1             | 0       | 0         | 2    |                    |
| `built-end-row-crash`       | 5                    | a day off on every day, or none             | 0             | 2       | 0         | 2    |                    |
| `built-end-row-draft`       | 4                    | a stretch over every day, or none           | 0             | 0       | 1         | 2    | saved first        |
| `built-end-row-publish`     | 4                    | a day off on every day, or none             | 1             | 0       | 1         | 2    |                    |
| `built-end-row-mute`        | 4                    | a day off on every day, or none             | 0             | 0       | 0         | 2    | any mutes          |
| `built-calendar-mute`       | 4                    | all kinds                                   | 0             | 1       | 0         | 0    | any mutes          |
| `built-calendar-volume`     | 6                    | all kinds                                   | 0             | 1       | 0         | 0    | any volume changes |
| `built-calendar-by-hand`    | 6                    | all kinds                                   | 0             | 1       | 0         | 0    | any sounds by hand |

`built-calendar`, `built-later-start`, `built-day-off-today`, and `built-calendar-long-jumps` also follow the true time.

In a config without publishes, the plans are those that Genta can start with.

The limit stands for the 31 days of `HISTORY_DAYS`. The other configs have no limit, because it is larger than their number of minutes. The bounds of the `limit-*`, `break-*`, and `can-*` configs are in the files. They only have to reach one failure.

A bug that needs more minutes, clock changes, crashes, or publishes than these is out of reach. So is a mix that no config has, such as a crash while the battery is empty.

## Not covered

- Weekdays. In the plans with a calendar, every date has the same usual bells, so nothing here checks that a row or a later week uses the bells of the right weekday. Tests cover it.
- What the calendar shows: `kindOfDay`, `planFrom`, `changeToday`, and `overview` with its search for the next bell. The limit of 366 days has no config, because no ring depends on it.
- The warm-up of the player in the minute before a bell, also before midnight and on a day off. Tests cover it.
- The refusals of `endRow` and `undoEnd`. The model takes no step when the code refuses. Its plans have no second row with bells that could make `undoEnd` refuse.
- `SaveCalendar` as the screen does it. It keeps the rows of the draft that are over. The model saves whole plans, and `Publish` adds the past dates of the live rows.
- A date that is over, when the published plan has a row for it and a live row that the plan leaves out covered it too. The design promises nothing there, and the rules accept what the engine does.
- The calendar together with any of these: a mute and a clock change, volume 0 and a clock change, or an early end with volume 0 or a sound by hand. An early end and a far clock jump are also not together in any config.
- Time inside a minute. The two-second wait, the five-second look, and the length of a sound are not modelled, and the model never says that a bell rings soon. A bell may start just after its minute, when the clock moves between the second reading and the sound.
- Two sounds at once. The model has one bell in hand at a time, because the `oneSound` permit in `bellEngine.ts` allows no more. The model takes the permit as given, and a test checks it.
- Whether every bell of a minute gets its turn, and the order that `place` keeps. The model lets Genta pick any waiting bell, so the rules hold for every order. Tests cover both.
- The first look ever, with no saved position. The model starts just after it.
- Muting together with a far clock jump and a publish. The two `limit-holiday-*` limits hold on a muted day too, and nobody checked whether the added bell then says `muted` or missed.
- Other mixes on a muted day: a crash beside a far clock jump, a publish and two clock changes across midnight, and a clock change with a sound by hand.
- The true-time rules on a muted day, such as `NothingForgotten`. A catch-up writes the same rows on a muted day, with another state, and `Recorded` checks them there by the clock.
- `ringNow`, `hear`, `stopHearing`, and `stop` as such: whether a sound by hand starts, why it cannot, and whether `stop` waits for silence. Tests cover them. `stop` before a due bell has started its sound only delays that bell until the next look.
- Volume 0 with more than one of these at once: a publish, a mute, and a crash. On a muted day, no config has volume 0 with both a clock change and a crash.
- The second reading of the volume in `ringBell`. Without it, a bell could sound at the volume from before the player got ready, and no rule would notice. A test checks it.
- A bell that is claimed or muted just after the user changed the volume. The model has those orders, and the two `can-*-behind-the-volume` configs show them. The rules accept them, because the volume was read during the turn.
- A mute that is dropped together with a publish. `publish` drops it in the same `catchUp` as a look does. `built-mute-renamed-bell` has the order, but no true-time rule.
- What a screen shows for the bells that pass between the drop of a mute and the return of the clock to that day. They are recorded as missed, not as muted.
- Which sound plays, also the usual one, how loud it is, the `problem` on a ring, `health`, `day`, and `overview`. So the rules say that a row exists, not that a screen shows it.
- The match of a ring and a bell by minute, name, and sound. Each bell has a fixed number here, and a renamed bell is another number.
- Two far clock changes in a row before the clock returns, such as 2026 to 2009 to 1999. The `limit-far-jumps-*` configs show what that costs.
- Any failed write but the end of a bell. SQLite and the disk are trusted to keep a committed transaction whole.
- The calendar arithmetic in `localTime.ts`.
