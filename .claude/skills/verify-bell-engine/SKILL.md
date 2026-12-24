---
name: verify-bell-engine
description: Model-check Genta's bell engine (catching up, clock changes, claiming a ring, crashes, and publishing) against the rules in docs/plan.md. Use after any change to apps/desktop/src/bells/ringRecord.ts or bellEngine.ts, to the engine or ring table in database.ts, or to the design in docs/bell-engine.md, and before you decide that a missing, extra, or repeated bell cannot happen.
---

# Verify the bell engine

**The rules.** A bell never rings twice. A bell that did not ring is recorded. Editing changes nothing that rings until the user publishes.
**The harm if one breaks.** A school hears a bell twice, or misses one and nobody can see that it was missed.

`specs/BellEngine.tla` is a TLA+ model of the engine. TLC, the TLA+ model checker, tries every order of clock changes, sleeps, crashes, publishes, speaker failures, and engine steps, within the bounds in each `.cfg`. The tests in `bellEngine.test.ts` try only the orders that someone wrote down.

The model is written by hand. It does not read the code, so a change to the code never makes the check fail by itself. You have to bring the change into the model first.

## Decide whether your change touches the model

It does if it changes a row of the coverage table below. That means what a look writes or deletes, which position it goes on from, what one transaction holds, when a ring is claimed, or what `publish` does.

```sh
git diff fcdd13f -- apps/desktop/src/bells/ringRecord.ts apps/desktop/src/bells/bellEngine.ts apps/desktop/src/bells/database.ts docs/bell-engine.md
```

**The model was last confirmed against the code at commit `fcdd13f`.** Move this commit forward, here and in the command, only after you have checked that the table and the model describe the code at the new commit.

## Run it

```sh
specs/check.sh            # every config, about a minute and a half
specs/check.sh 'break-*'  # some configs, by name or glob
```

It needs Java 11 or later. It downloads `tla2tools.jar` 1.7.4 once into `~/.cache/genta-tla/` and checks its SHA-256. Two configs run at a time, each with 512 MB of memory and one worker, so TLC finds the same trace every time.

Each `.cfg` says on its `EXPECT:` line whether its run must pass or which rule it must break. The script exits non-zero when a run ends in another way, and prints the trace. A `break-*` config that passes is a failure too, because the check can no longer see that bug.

Read every trace with the pstack `/statechart` skill. It retells the shortest path to a broken rule in plain words. For a passing config that is small enough, it draws how the engine moves between states.

## What is checked

| Rule                      | It says                                                                                                                                                    |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NeverTwice`              | Rule 1. No ring makes a second sound.                                                                                                                      |
| `NeverTwiceUnderANewName` | Rule 1, for a bell that a publish renamed. The minute does not sound under both names.                                                                     |
| `ClaimedBeforeSound`      | Rule 1. While a sound plays, its claim is on disk.                                                                                                         |
| `Recorded`                | Rule 2, by the clock that Windows shows. Each bell that was due in the last 31 days has a row.                                                             |
| `NothingForgotten`        | Rule 2, by the true time. Once the clock is right, each bell that was due while the clock was right has a row, even when the clock was wrong in between.   |
| `NoRealBellLost`          | Rule 2, by the true time, for a week that does not change. Each bell of the last 31 days has a row, even when the clock was wrong at the time of the bell. |
| `NoRealBellLostEarly`     | The same, for as long as the true time is within 31 days of the first look.                                                                                |
| `NothingInvented`         | After an empty battery, the record names no bell that was not due.                                                                                         |
| `NothingAddedToThePast`   | The same for the minutes before the one on the clock, whether the clock is right or not. Only two `limit-*` configs use it, and both break it.             |
| `GetsItsChance`           | A due bell whose minute is on the clock can still ring, unless its minute already rang.                                                                    |
| `OnlyPublishedBellsRing`  | Rule 3. Genta claims only bells that were due under the last published week.                                                                               |

A bell is **due** in a minute when it is in the published week at the moment when the clock reaches that minute. Three cases need care:

- A minute that comes again after the clock was set back is due again, under the week that is live by then.
- When a jump forward passes a minute that Genta already caught up with, or lands on the position that was set aside, that minute is not due again.
- A clock change that is undone before Genta looks does not count, because Genta cannot see it.

The rules look only at moments when Genta has caught up with the clock.

## The configs

| Configs   | Expect | What they show                                                                                                               |
| --------- | ------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `built-*` | pass   | What the engine keeps.                                                                                                       |
| `break-*` | fails  | Deliberate bugs, at least one for each rule. Those that start with "An old hole" bring back a hole that the engine once had. |
| `limit-*` | fails  | Known limits. The next section lists them.                                                                                   |
| `can-*`   | fails  | Not rules. They prove that the model reaches the cases that matter.                                                          |

The first line of each `.cfg` says what it is about.

### The known limits

These configs expect a failure that the engine accepts. "Limits" in `docs/bell-engine.md` lists all of them. It also lists the second bell of a minute that is missed because the first one plays too long. That one has no config, because the model has no time inside a minute, and the bell is still recorded. Most of them need a jump of more than 31 days, and the engine takes no further changes for those.

| Config                              | What goes wrong                                                                                                                          |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `limit-rang-on-wrong-day`           | A bell that rang under a wrong date is silent on the true one.                                                                           |
| `limit-removed-bell-shows`          | After a clock change and a publish, the record can name a bell that was not due.                                                         |
| `limit-silent-after-far-jump`       | The clock jumps far and returns within the minute of a waiting bell. The bell is recorded, and it stays silent.                          |
| `limit-far-jumps-lose-a-bell`       | Two far jumps in a row, and a missed bell has no row.                                                                                    |
| `limit-far-jumps-invent-a-bell`     | Two far jumps in a row, and the record names a bell that never was.                                                                      |
| `limit-long-gap-and-wrong-date`     | The computer was off for more than 31 days and starts with a wrong date. A missed bell has no row.                                       |
| `limit-first-step-lands-far`        | A wrong date is corrected in steps. The first step is longer than 31 days and lands far from the old position. A missed bell has no row. |
| `limit-wrong-date-for-long`         | Genta runs for more than 31 days under a far wrong date, and short steps correct it. Missed bells have no row.                           |
| `limit-holiday-then-far-set-back`   | A gap of more than 31 days, a publish, and a clock set far back. A recorded minute gets a missed bell of the new week.                   |
| `limit-holiday-then-short-set-back` | The same with a set-back of 31 days or less that lands within 31 days of the position before the gap.                                    |
| `limit-unseen-set-back`             | The clock went back and forth again before Genta looked, and Genta cannot see that.                                                      |
| `limit-sound-never-stops`           | A sound goes on after Genta cut it, and a later bell is missed behind it. The bell is recorded.                                          |

### Why a catch-up skips a minute that has a waiting ring

`can-meet-waiting-minute` shows that `recordBells` needs its `continue`. After a gap of more than 31 days, a position stays set aside. When the clock is then set back, the catch-up can go over minutes that are already recorded. The `continue` keeps the new week from adding a missed bell to a minute that has a waiting ring. It cannot protect a minute that had no bell, which is what the two `limit-holiday-*` configs show. No rule notices when the line is gone, so do not remove it because the check still passes.

## Coverage

One action is one transaction, one statement, or one step of the player.

| Model                                           | Code                                                                                                                                                                                                                                       |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Look`, `LookAt`                                | `look` in `bellEngine.ts`: `interruptRinging` when no bell is being rung, then `catchUp`                                                                                                                                                   |
| `CaughtUp`, `CatchUp`                           | `catchUp` in `ringRecord.ts`, one transaction                                                                                                                                                                                              |
| `JumpedFar`, `HasReturned`, `After`, `ReturnTo` | `jumpedFar`, `hasReturned`, `after`, and `returnTo` in `catchUp`                                                                                                                                                                           |
| `Withdrawn`                                     | The `UPDATE` to `withdrawn` in `catchUp`                                                                                                                                                                                                   |
| `RecordBells`                                   | `recordBells` in `ringRecord.ts`                                                                                                                                                                                                           |
| `Publish`                                       | `publish` in `ringRecord.ts`, one transaction                                                                                                                                                                                              |
| `SaveDraft`                                     | `saveDayPlan` and `saveSchedule` in `schedules.ts`                                                                                                                                                                                         |
| `Pick`                                          | `startRinging` and the loop of `ringMinute` in `bellEngine.ts`. The step holds the interrupt of the older bell, its `settle`, and the release of the `speaker` permit. While a new bell waits for the permit, `Pick` has not happened yet. |
| `Ready`, `LeaveWaiting`                         | `ringBell`: `prepare`, then the second reading of the clock                                                                                                                                                                                |
| `Claim`                                         | `claim` in `ringRecord.ts`                                                                                                                                                                                                                 |
| `Play`, `PlayEnds`                              | `play` and `settle` in `ringBell`. A `settle` that fails leaves the row at `ringing`.                                                                                                                                                      |
| `CrashAndRestart`                               | The process dies. Only the disk is left. `PRAGMA synchronous = FULL` in `database.ts` is why a claim survives.                                                                                                                             |
| `Tick`, `SetClock`                              | What `LocalClock.minute` returns. A new time zone is a `SetClock`. A sleep is several `Tick` steps with no other step between them.                                                                                                        |

## Read an unexpected failure

1. Retell the trace as steps in the words of the engine, such as "a look records 06:45, the clock goes back, then a publish lands".
2. Find each step in the coverage table and open that code.
3. If the code can take those steps in that order, the bug is real. Write the steps as a test in `bellEngine.test.ts`, where `setWallClock` moves the clock, and run it. Report the bug. Do not weaken a rule or the model until it passes.
4. If the code cannot take one of the steps, the model is wrong. Fix the model, and say what you changed.

`ring` and `due` can hold a bell from an earlier pass of the same minute, so follow `clock`, `position`, and `returnTo` first.

## Bring a changed engine into the model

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

The limit stands for the 31 days of `HISTORY_DAYS`. The other configs have no limit, because it is larger than their number of minutes. The bounds of the `limit-*`, `break-*`, and `can-*` configs are in the files. They only have to reach one failure.

A bug that needs more minutes, clock changes, crashes, or publishes than these is out of reach. So is a mix that no config has, such as a crash while the battery is empty.

## Not covered

- Time inside a minute. The two-second wait, the five-second look, and the length of a sound are not modelled, and the model never says that a bell rings soon. A bell may start just after its minute, when the clock moves between the second reading and the sound.
- Two sounds at once. The model has one bell in hand at a time, because the `speaker` permit in `bellEngine.ts` allows no more. The model takes the permit as given, and a test checks it.
- Whether every bell of a minute gets its turn, and the order that `place` keeps. The model lets Genta pick any waiting bell, so the rules hold for every order. Tests cover both.
- The first look ever, with no saved position. The model starts just after it.
- Which sound plays, the `problem` on a ring, `health`, and `day`. So the rules say that a row exists, not that a screen shows it.
- The match of a ring and a bell by minute, name, and sound. Each bell has a fixed number here, and a renamed bell is another number.
- Two far clock changes in a row before the clock returns, such as 2026 to 2009 to 1999. The `limit-far-jumps-*` configs show what that costs.
- Any failed write but the end of a bell. SQLite and the disk are trusted to keep a committed transaction whole.
- The calendar arithmetic in `localTime.ts`.
