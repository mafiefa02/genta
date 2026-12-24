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
git diff 0df1f4b -- apps/desktop/src/bells/ringRecord.ts apps/desktop/src/bells/bellEngine.ts apps/desktop/src/bells/database.ts docs/bell-engine.md
```

**The model was last confirmed against the code at commit `0df1f4b`.** Move this commit forward, here and in the command, only after you have checked that the table and the model describe the code at the new commit.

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
| `NothingInvented`         | After an empty battery, the record names no bell that was not due.                                                                                         |
| `GetsItsChance`           | A due bell whose minute is on the clock can still ring, unless its minute already rang.                                                                    |
| `OnlyPublishedBellsRing`  | Rule 3. Genta claims only bells that were due under the last published week.                                                                               |

A bell is **due** in a minute when it is in the published week at the moment when the clock reaches that minute. Three cases need care:

- A minute that comes again after the clock was set back is due again, under the week that is live by then.
- When a jump forward passes a minute that Genta already caught up with, or lands on the position that was set aside, that minute is not due again.
- A clock change that is undone before Genta looks does not count, because Genta cannot see it.

The rules look only at moments when Genta has caught up with the clock.

## The configs

| Configs      | Expect | What they show                                                                                                               |
| ------------ | ------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `built-*`    | pass   | What the engine keeps.                                                                                                       |
| `break-*`    | fails  | Deliberate bugs, at least one for each rule. Those that start with "An old hole" bring back a hole that the engine once had. |
| `hole-*`     | fails  | Open holes in the engine.                                                                                                    |
| `proposed-*` | pass   | A change that is not built, and that closes `hole-short-correction`.                                                         |
| `limit-*`    | fails  | Known limits. `docs/bell-engine.md` accepts all of them but `limit-unseen-set-back`, which Genta cannot see.                 |
| `can-*`      | fails  | Not rules. They prove that the model reaches the cases that matter.                                                          |

The first line of each `.cfg` says what it is about.

### The open holes

A jump of more than 31 days sets the old position aside. Only another jump of more than 31 days uses it. A shorter correction leaves out the bells between the old position and the corrected clock:

- `hole-short-correction`. The computer is off for two days and starts with a clock that is 30 days ahead of the true time. That is a jump of 32 days, and the correction is one of 30. The missed bells of the days off have no row.
- `hole-correction-in-steps`. Genta runs all the time. The clock jumps 41 days ahead, and somebody corrects it by 18 days and then by 23.

The proposed change is `ReturnsByShortJump`. A clock that is set back by 31 days or less also goes on from the position that was set aside, when that position is earlier and at most 31 days away. It closes `hole-short-correction`, and the story of `hole-correction-in-steps` above. That config still fails with the change, because its bounds also allow a first step of more than 31 days that lands far from the old position. The change does not help after a gap of more than 31 days either.

When the engine takes the change, make it the only behaviour of `HasReturned`. Turn `hole-short-correction` into a `break-*` config, and `hole-correction-in-steps` into a `limit-*` config.

### Why a catch-up skips a minute that has a waiting ring

`can-meet-waiting-minute` proves that `recordBells` needs its `continue`. After a gap of more than 31 days, a position stays set aside. When the clock is then set back by more than 31 days, the catch-up goes over minutes that are already recorded. Without the `continue`, the new week adds missed bells beside the old ones. No rule above notices that, so do not remove the line because the check still passes.

## Coverage

One action is one transaction, one statement, or one step of the player.

| Model                                           | Code                                                                                                                                |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `Look`, `LookAt`                                | `look` in `bellEngine.ts`: `interruptRinging` when no bell is being rung, then `catchUp`                                            |
| `CaughtUp`, `CatchUp`                           | `catchUp` in `ringRecord.ts`, one transaction                                                                                       |
| `JumpedFar`, `HasReturned`, `After`, `ReturnTo` | `jumpedFar`, `hasReturned`, `after`, and `returnTo` in `catchUp`                                                                    |
| `Withdrawn`                                     | The `UPDATE` to `withdrawn` in `catchUp`                                                                                            |
| `RecordBells`                                   | `recordBells` in `ringRecord.ts`                                                                                                    |
| `Publish`                                       | `publish` in `ringRecord.ts`, one transaction                                                                                       |
| `SaveDraft`                                     | `saveDayPlan` and `saveSchedule` in `schedules.ts`                                                                                  |
| `Pick`                                          | `startRinging` and the loop of `ringMinute` in `bellEngine.ts`, with the interrupt of the bell before it                            |
| `Ready`, `LeaveWaiting`                         | `ringBell`: `prepare`, then the second reading of the clock                                                                         |
| `Claim`                                         | `claim` in `ringRecord.ts`                                                                                                          |
| `Play`, `PlayEnds`                              | `play` and `settle` in `ringBell`. A `settle` that fails leaves the row at `ringing`.                                               |
| `CrashAndRestart`                               | The process dies. Only the disk is left. `PRAGMA synchronous = FULL` in `database.ts` is why a claim survives.                      |
| `Tick`, `SetClock`                              | What `LocalClock.minute` returns. A new time zone is a `SetClock`. A sleep is several `Tick` steps with no other step between them. |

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

The limit stands for the 31 days of `HISTORY_DAYS`. The other configs have no limit, because it is larger than their number of minutes. The bounds of the `hole-*`, `limit-*`, and `break-*` configs are in the files. They only have to reach one failure.

A bug that needs more minutes, clock changes, crashes, or publishes than these is out of reach. So is a mix that no config has, such as a crash while the battery is empty.

## Not covered

- Time inside a minute. The two-second wait, the five-second look, and the length of a sound are not modelled, and the model never says that a bell rings soon. A bell may start just after its minute, when the clock moves between the second reading and the sound.
- Whether every bell of a minute gets its turn, and the order that `place` keeps. The model lets Genta pick any waiting bell, so the rules hold for every order. Tests cover both.
- The first look ever, with no saved position. The model starts just after it.
- Which sound plays, the `problem` on a ring, `health`, and `day`. So the rules say that a row exists, not that a screen shows it.
- The match of a ring and a bell by minute, name, and sound. Each bell has a fixed number here, and a renamed bell is another number.
- Two far clock changes in a row before the clock returns, such as 2026 to 2009 to 1999. The `limit-far-jumps-*` configs show what that costs.
- Any failed write but the end of a bell. SQLite and the disk are trusted to keep a committed transaction whole.
- The calendar arithmetic in `localTime.ts`.
