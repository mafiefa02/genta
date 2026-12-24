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
git diff 8c9013f -- apps/desktop/src/bells/ringRecord.ts apps/desktop/src/bells/bellEngine.ts apps/desktop/src/bells/database.ts docs/bell-engine.md
```

**The model was last confirmed against the code at commit `8c9013f`.** Move this commit forward, here and in the command, only after you have checked that the table and the model describe the code at the new commit.

## Run it

```sh
specs/check.sh            # every config, about two minutes
specs/check.sh 'hole-*'   # some configs, by name or glob
```

It needs Java 11 or later. It downloads `tla2tools.jar` 1.7.4 once into `~/.cache/genta-tla/` and checks its SHA-256. TLC gets 1 GB of memory and 2 workers.

Each `.cfg` says on its `EXPECT:` line whether its run must pass or which rule it must break. The script exits non-zero when a run ends in another way, and prints the trace. A `break-*` config that passes is a failure too, because the check can no longer see that bug.

Read every trace with the pstack `/statechart` skill. It retells the shortest path to a broken rule in plain words. For a passing config that is small enough, it draws how the engine moves between states.

## What is checked

| Rule                     | It says                                                                                                                                                  |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NeverTwice`             | Rule 1. No ring makes a second sound.                                                                                                                    |
| `ClaimedBeforeSound`     | Rule 1. While a sound plays, its claim is on disk.                                                                                                       |
| `Recorded`               | Rule 2, by the clock that Windows shows. Each bell that was due in the last 31 days has a row.                                                           |
| `NothingForgotten`       | Rule 2, by the true time. Once the clock is right, each bell that was due while the clock was right has a row, even when the clock was wrong in between. |
| `NothingInvented`        | The reason for the 31-day rule. After an empty battery, the record names no bell that was not due. Only the `*-battery` configs check it.                |
| `GetsItsChance`          | A due bell whose minute is on the clock can still ring, unless its minute already rang.                                                                  |
| `OnlyPublishedBellsRing` | Rule 3. Genta claims only bells that were due under the last published week.                                                                             |

A bell is **due** in a minute when it is in the published week at the moment when the clock reaches that minute. Three cases need care:

- A minute that comes again after the clock was set back is due again, under the week that is live by then.
- When a jump forward passes a minute that Genta already caught up with, or lands on the position that was set aside, that minute is not due again.
- A clock change that is undone before Genta looks does not count, because Genta cannot see it.

The rules look only at moments when Genta has caught up with the clock.

## The configs

| Configs      | Expect | What they show                                                                               |
| ------------ | ------ | -------------------------------------------------------------------------------------------- |
| `built-*`    | pass   | What the engine keeps as it is built.                                                        |
| `hole-*`     | fails  | Known holes in the engine as built. Each one breaks a rule.                                  |
| `proposed-*` | pass   | The engine with the three proposed changes. They close every hole.                           |
| `limit-*`    | fails  | Known limits. `docs/bell-engine.md` accepts the first, and Genta cannot see the second.      |
| `break-*`    | fails  | Deliberate bugs, at least one for each rule.                                                 |
| `can-*`      | fails  | Not rules. They prove that the model reaches a minute with two bells, and a corrected clock. |

The first line of each `.cfg` says what it is about.

The three proposed changes are switches in the model. All three are off in every config except `proposed-*`.

| Switch                | Change                                                                                                                                                                                                                                                                             | Closes                                                             |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `WithdrawNotDelete`   | A clock set back deletes no ring. Every `waiting` ring from the current minute on becomes `withdrawn`, which cannot be claimed and shows as missed. A catch-up turns it back to `waiting` when it reaches the minute, the bell is in the live week, and no ring there was claimed. | `hole-set-back-forgets`, `hole-same-minute`, `hole-old-bell-rings` |
| `RecordBesideClaimed` | When a catch-up reaches a minute that already rang, it adds the bells of the live week that have no ring there, as `withdrawn`.                                                                                                                                                    | `hole-new-bell-unrecorded`                                         |
| `GoOnFromEither`      | Every jump of more than 31 days, forwards too, sets the old position aside. A later jump of more than 31 days that lands within 31 days of that position, or passes it, goes on from it. It needs the first switch.                                                                | `hole-year-ahead`, `hole-off-at-return`                            |

When the engine takes one of these changes, turn its switch on in every `built-*` and `break-*` config. Turn the matching `hole-*` configs into passing ones, or delete them.

## Coverage

One action is one transaction, one statement, or one step of the player.

| Model                                                 | Code                                                                                                                                |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `Look`, `LookAt`                                      | `look` in `bellEngine.ts`: `interruptRinging` when no bell is being rung, then `catchUp`                                            |
| `CaughtUp`, `CatchUp`                                 | `catchUp` in `ringRecord.ts`, one transaction                                                                                       |
| `HasReturned`, `Last`, `HasLeft`, `After`, `ReturnTo` | `hasReturned`, `last`, `hasLeft`, `after`, and `returnTo` in `catchUp`                                                              |
| `RedoUntil`, `RowsLeft`                               | `redoUntil` and the `DELETE` in `catchUp`                                                                                           |
| `Reach`                                               | `minutesWithRings` and the `INSERT` in `catchUp`                                                                                    |
| `Publish`                                             | `publish` in `ringRecord.ts`, one transaction                                                                                       |
| `SaveDraft`                                           | `saveDayPlan` and `saveSchedule` in `schedules.ts`                                                                                  |
| `Pick`                                                | `startRinging` and the loop of `ringMinute` in `bellEngine.ts`, with the interrupt of the bell before it                            |
| `Ready`, `LeaveWaiting`                               | `ringBell`: `prepare`, then the second reading of the clock                                                                         |
| `Claim`                                               | `claim` in `ringRecord.ts`                                                                                                          |
| `Play`, `PlayEnds`                                    | `play` and `settle` in `ringBell`. A `settle` that fails leaves the row at `ringing`.                                               |
| `CrashAndRestart`                                     | The process dies. Only the disk is left. `PRAGMA synchronous = FULL` in `database.ts` is why a claim survives.                      |
| `Tick`, `SetClock`                                    | What `LocalClock.minute` returns. A new time zone is a `SetClock`. A sleep is several `Tick` steps with no other step between them. |

## Read an unexpected failure

1. Retell the trace as steps in the words of the engine, such as "a look records 06:45, the clock goes back, then a publish lands".
2. Find each step in the coverage table and open that code.
3. If the code can take those steps in that order, the bug is real. Write the steps as a test in `bellEngine.test.ts`, where `setWallClock` moves the clock, and run it. Report the bug. Do not weaken a rule or the model until it passes.
4. If the code cannot take one of the steps, the model is wrong. Fix the model, and say what you changed.

`ring` and `due` can hold a bell from an earlier pass of the same minute, so follow `clock`, `position`, and `returnTo` first.

## Bring a changed engine into the model

1. Change the actions that the coverage table names. Keep one transaction as one action.
2. If the change removes a safeguard, add a value of `Bug` that removes it in the model, and a `break-*` config that expects the failure.
3. Run every config. Each `break-*` config must still fail with its own rule.
4. Update the coverage table and the commit above.

## Bounds

| Configs                             | Minutes              | Bells | Weeks to publish                 | Clock changes | Crashes | Publishes |
| ----------------------------------- | -------------------- | ----- | -------------------------------- | ------------- | ------- | --------- |
| `built-publish`                     | 4                    | 2     | 2 chosen weeks                   | 0             | 1       | 2         |
| `built-clock`                       | 4                    | 2     | 3 chosen weeks                   | 2             | 1       | 0         |
| `built-clock-true-time`             | 4                    | 1     | every week with one ring at most | 2             | 1       | 0         |
| `built-rule-1`, `proposed-rules`    | 3                    | 2     | 2 chosen weeks                   | 2             | 1       | 1         |
| `proposed-true-time`                | 3                    | 1     | every week                       | 2             | 1       | 1         |
| `built-battery`, `proposed-battery` | 7, with a limit of 2 | 1     | every week with one ring at most | 2             | 0       | 1         |
| `proposed-long-jumps`               | 6, with a limit of 2 | 1     | every week with one ring at most | 2             | 0       | 0         |

The limit stands for the 31 days of `HISTORY_DAYS`. The other configs have no limit, because it is larger than their number of minutes. The bounds of the `hole-*`, `limit-*`, and `break-*` configs are in the files. They only have to reach one failure.

A bug that needs more minutes, clock changes, crashes, or publishes than these is out of reach. So is a mix that no config has, such as a crash while the battery is empty.

## Not covered

- Time inside a minute. The two-second wait, the five-second look, and the length of a sound are not modelled, and the model never says that a bell rings soon. A bell may start just after its minute, when the clock moves between the second reading and the sound.
- Whether every bell of a minute gets its turn, and in which order. The model lets Genta pick any waiting bell. Tests cover both.
- Which sound plays, the `problem` on a ring, `health`, `coming`, and `day`.
- A bell that a publish renames or copies. Each bell has a fixed number here. In the code a new week has no link to the old rings, which is why a minute that rang must not ring again.
- Three far clock changes in a row, such as 2026 to 2009 to 1999 and back. `docs/bell-engine.md` lists what that loses.
- Any failed write but the end of a bell. SQLite and the disk are trusted to keep a committed transaction whole.
- The calendar arithmetic in `localTime.ts`.
