----------------------------- MODULE BellEngine -----------------------------
(***************************************************************************)
(* The bell engine in apps/desktop/src/bells, checked against the rules in *)
(* docs/plan.md. docs/bell-engine.md describes the design.                 *)
(* .claude/skills/verify-bell-engine/SKILL.md maps each action to the code *)
(* that it stands for.                                                     *)
(*                                                                         *)
(* A minute is a number, and later minutes are larger numbers. It stands   *)
(* for a date and a wall-clock time, so the same time on two days is two   *)
(* minutes, and a week is a set of bells for each minute.                  *)
(*                                                                         *)
(* A plan is a usual week, the rows of the calendar, and a later start. It *)
(* says which bells a minute has, by the date of the minute. A plan without*)
(* rows and without a later start has the same week on every date.         *)
(*                                                                         *)
(* The computer has two clocks here. `clock` is what Windows shows, and    *)
(* it is all that Genta can see. `real` is the true time. No action of     *)
(* Genta reads it. Only the rules do.                                      *)
(*                                                                         *)
(* Sleep has no action of its own. A computer that sleeps, a computer that *)
(* is off, and a slow Genta are all the same thing here: the clock moves   *)
(* several times and Genta takes no step.                                  *)
(*                                                                         *)
(* A bell that the user rings by hand is only a sound that needs the turn. *)
(* It has no ring, so the rules do not speak about it.                     *)
(*                                                                         *)
(* `Bug` breaks the engine on purpose, to show that each rule can fail.    *)
(* With "none", this is the engine as built.                               *)
(***************************************************************************)
EXTENDS Integers, FiniteSets, Sequences

CONSTANTS
    Minutes,            \* how many minutes there are
    Bells,              \* bell numbers
    Plans,              \* the plans that can go live
    Start,              \* the minute of the first look
    Limit,              \* how far a catch-up reaches. It stands for HISTORY_DAYS, 31 days.
    MaxClockSets,       \* how often somebody sets the clock, to any minute
    MaxCrashes,         \* how often Genta dies and starts again
    MaxPublishes,       \* how often a plan goes live
    MaxEnds,            \* how often a row ends early or comes back, both counted together
    HasRealTime,        \* TRUE: follow the true time, for the rules that need it
    OnlyFarBack,        \* TRUE: the clock is only ever set right, or back by more than Limit
    CountUnseenSetBack, \* TRUE: ask more of Genta than it can see. See Tick.
    LooksAtOnce,        \* TRUE: Genta looks after every move of the clock, so it never sleeps
    HasDraft,           \* TRUE: a plan is saved first, and publish copies what was saved
    DayLength,          \* how many minutes a day has
    HasMute,            \* TRUE: the user mutes and unmutes a day, as often as they like
    HasVolume,          \* TRUE: the user turns the volume to 0 and up again, as often as they like
    ByHand,             \* TRUE: the user rings by hand and presses Stop, as often as they like
    Bug                 \* "none", or the name of one deliberate bug

Minute == 0..(Minutes - 1)
NoMinute == -1
NoDay == -1

VARIABLES
    \* The world
    clock, real, speaker,
    \* On disk: the saved schedule, the `engine` row, and the `ring` table
    draft, live, position, returnTo, mutedOn,
    ended,      \* the row that somebody ended early, as it was before, or NoRow
    audible,    \* TRUE while the volume is above 0. How loud a bell is does not matter here.
    ring,
    \* In memory: the minute whose bells have their turn since the last look, the bell that Genta is
    \* working on, and TRUE between the write of a mute and the cut of the bell that rings
    minute, ringer, cutting,
    \* Kept for the rules only. Genta never reads them.
    published,  \* minute -> the bells that the user made live
    beforeEnd,  \* `published` as it was before the last row ended early
    edited,     \* TRUE while the user has saved something that is not live
    asked,      \* the day that the user muted, until an unmute, a mute of another day, or a look at
                \* an earlier date
    pressedOn,  \* the true days on which the user muted something
    unseen,     \* minutes that the clock reached since the last look
    unseenTrue, \* those of them that the clock showed at their true time
    leftOut,    \* minutes that the last looks left out, because they were more than Limit ago
    reached,    \* the minutes that Genta caught up with
    due,        \* minute -> the bells that were due, by the clock
    trueMinutes,\* the minutes that Genta caught up with and the clock showed at their true time
    trulyDue,   \* minute -> the bells that were due in such a minute
    silenced,   \* the minutes that the clock showed on a day that was muted at that time
    mutedRings, \* the rings that were ever recorded as muted
    mutedEarly, \* those of them that were recorded before their true minute
    turnVolumes,\* the values of `audible` in the turn of the bell in hand, while the clock showed its
                \* minute, up to the reading
    quietRings, \* the rings that were recorded as muted in a turn that saw volume 0
    sounded,    \* the rings that made a sound
    twice,      \* TRUE once a ring made a second sound
    wrongBell,  \* TRUE once Genta claimed a bell that was not due
    early,      \* the rings that made their sound before their true minute
    \* Counts that keep the model finite
    clockSets, crashes, publishes, ends

plans  == <<draft, live, ended>>
saved  == <<plans, position, returnTo, mutedOn, audible>>
disk   == <<saved, ring>>
memory == <<minute, ringer, cutting>>
wishes == <<published, beforeEnd, edited, asked, pressedOn>>
duties == <<unseen, unseenTrue, leftOut, reached, due, trueMinutes, trulyDue, silenced, mutedRings,
            mutedEarly>>
sounds == <<sounded, twice, early>>
ghosts == <<wishes, duties, sounds, wrongBell, quietRings>>
counts == <<clockSets, crashes, publishes, ends>>
vars   == <<clock, real, speaker, disk, memory, ghosts, turnVolumes, counts>>

\* "none" means that the table has no row. Besides these four, a row can be "waiting", "withdrawn",
\* or "muted". "missed" exists only in a deliberate bug.
Claimed == {"ringing", "rang", "interrupted", "failed"}

Idle == [step |-> "idle", minute |-> NoMinute, bell |-> 0]

Day(m) == m \div DayLength

\* The date is what mutes a bell, so the day after a muted day is not muted.
MutedOn(day, m) == day # NoDay /\ Day(m) = day

\* The user mutes only today. So a mute for a day after the one on the clock means that the clock was
\* wrong then or is wrong now, and it does not count any more.
UpToToday(day, now) == IF day # NoDay /\ Day(now) < day THEN NoDay ELSE day

\* A minute that rang, tried to, or was muted. It never rings again.
IsOver(rows, m) == \E b \in Bells : rows[m][b] \notin {"none", "waiting", "withdrawn"}

(***************************************************************************)
(* What rings on a date: calendar.ts                                       *)
(***************************************************************************)

Silent == [m \in Minute |-> {}]
NoRow == [id |-> 0, from |-> NoDay, to |-> NoDay, off |-> TRUE, week |-> Silent]
NoLater == [from |-> NoDay, week |-> Silent]

Covers(row, day) == row.from <= day /\ day <= row.to

\* `dayOn` and `bellsBetween`. The rows are a sequence, because the code takes the first row with
\* bells that covers the date. Only a publish can leave two of them there, and only for past dates.
BellsOn(plan, day, m) ==
    LET covering == SelectSeq(plan.rows, LAMBDA row : Covers(row, day))
        daysOff  == SelectSeq(covering, LAMBDA row : row.off)
        others   == SelectSeq(covering, LAMBDA row : ~row.off)
        hasBegun == plan.later.from # NoDay /\ plan.later.from <= day /\ Bug # "laterNeverBegins"
    IN  IF daysOff # <<>> /\ ~(Bug = "rowBeatsDayOff" /\ others # <<>>) THEN {}
        ELSE IF others # <<>> THEN Head(others).week[m]
        ELSE IF hasBegun THEN plan.later.week[m]
        ELSE plan.usual[m]

\* `endBefore` in calendar.ts takes `today` and the dates after it out of a row.
EndBefore(row, today) ==
    IF row.to < today THEN <<row>>
    ELSE IF row.from < today /\ Bug # "endForgetsThePast"
        THEN <<[row EXCEPT !.to = IF Bug = "endsTomorrow" THEN today ELSE today - 1]>>
    ELSE <<>>

\* `endBefore` for the rows with one of the ids. The other rows stay as they are.
RECURSIVE EndIn(_, _, _)
EndIn(rows, ids, today) ==
    IF rows = <<>> THEN <<>>
    ELSE (IF Head(rows).id \in ids THEN EndBefore(Head(rows), today) ELSE <<Head(rows)>>)
             \o EndIn(Tail(rows), ids, today)

IdsOf(rows) == {rows[i].id : i \in DOMAIN rows}

\* `withHistory` in calendar.ts: the dates before `today` of the live rows that the plan leaves out.
WithHistory(plan, today) ==
    LET missing == SelectSeq(live.rows, LAMBDA row : row.id \notin IdsOf(plan.rows))
    IN  IF Bug = "publishForgetsThePast" THEN plan
        ELSE [plan EXCEPT !.rows = @ \o EndIn(missing, IdsOf(missing), today)]

\* The bells that a catch-up at `now` finds in the live plan, for each minute.
LiveBells(now) ==
    LET plan == IF Bug = "draftRowRings" THEN [live EXCEPT !.rows = draft.rows] ELSE live
    IN  [m \in Minute |->
            IF Bug = "gapFollowsToday" THEN BellsOn(plan, Day(now), m)
            ELSE IF Bug = "dayOffIsMissed" /\ m < now
                THEN BellsOn([plan EXCEPT !.rows = SelectSeq(@, LAMBDA row : ~row.off)], Day(m), m)
            ELSE BellsOn(plan, Day(m), m)]

(***************************************************************************)
(* Catching up: `catchUp` in ringRecord.ts, one transaction at the minute  *)
(* `now`                                                                   *)
(***************************************************************************)

JumpedFar(now) ==
    /\ Bug # "nothingSetAside"
    /\ now < position - Limit \/ position + Limit < now

\* The clock is back within Limit of the position that was set aside, or past it.
HasReturned(now) ==
    /\ returnTo # NoMinute
    /\ returnTo <= now + Limit
    /\ IF now < position
         THEN \/ JumpedFar(now)
              \/ returnTo < position /\ now <= returnTo + Limit /\ Bug # "shortJumpNeverReturns"
              \/ Bug = "returnsAtAnyLook"
         ELSE \/ JumpedFar(now) /\ position < returnTo
              \/ Bug = "returnsAtAnyLook"

Lowest(a, b) == IF a < b THEN a ELSE b
Highest(a, b) == IF a < b THEN b ELSE a

\* The catch-up covers the minutes after this one, up to `now`.
After(now) ==
    LET last          == IF HasReturned(now) THEN returnTo ELSE position
        repeatsMinute == now < position \/ now < last
    IN  IF Bug = "noCatchUp" THEN now - 1
        ELSE Highest(IF repeatsMinute THEN Lowest(last, now - 1) ELSE last, now - Limit)

ReturnTo(now) ==
    IF HasReturned(now) THEN NoMinute
    ELSE IF JumpedFar(now) /\ (Bug = "forwardSetsNothingAside" => now < position) THEN position
    ELSE returnTo

\* The rings before the catch-up adds any. A clock that was set back withdraws the `waiting` rings
\* from the current minute on.
Withdrawn(now) ==
    [m \in Minute |-> [b \in Bells |->
        IF Bug = "currentMinuteReplaced" /\ m = now /\ ~IsOver(ring, m) THEN "none"
        ELSE IF now >= position \/ m < now \/ ring[m][b] = "none" THEN ring[m][b]
        ELSE IF Bug = "setBackWithdrawsRang" THEN "withdrawn"
        ELSE IF Bug = "setBackWithdrawsMuted" /\ ring[m][b] = "muted" THEN "withdrawn"
        ELSE IF ring[m][b] # "waiting" THEN ring[m][b]
        ELSE IF Bug = "setBackDeletes" THEN "none"
        ELSE IF Bug = "claimedMinuteStaysWaiting" /\ IsOver(ring, m) THEN "waiting"
        ELSE "withdrawn"]]

HasWaiting(rows, m) == \E b \in Bells : rows[m][b] = "waiting"

\* One minute that the catch-up at `now` covers, with its bells, while `day` is muted. A withdrawn ring
\* gets its chance again. In a past minute that means that it was missed, on a muted day too.
RecordBells(rows, m, bells, now, day) ==
    [b \in Bells |->
        IF b \notin bells[m] THEN rows[m][b]
        ELSE IF IsOver(rows, m)
            THEN IF rows[m][b] # "none" \/ Bug = "claimedMinuteSkipped" THEN rows[m][b]
                 ELSE IF Bug = "claimedMinuteRingsNewBell" THEN "waiting"
                 ELSE "withdrawn"
        ELSE IF HasWaiting(rows, m) /\ Bug # "waitingMinuteRefilled" THEN rows[m][b]
        ELSE IF rows[m][b] = "withdrawn" /\ m # now /\ Bug # "missedBecomesMuted" THEN "waiting"
        ELSE IF MutedOn(day, m) \/ (Bug = "muteNeverEnds" /\ day # NoDay) THEN "muted"
        ELSE IF Bug = "passedAtZeroIsMuted" /\ ~audible /\ m # now THEN "muted"
        ELSE "waiting"]

\* `muteAt` in ringRecord.ts.
MuteAt(now) ==
    IF Bug = "laterMuteKept" THEN mutedOn
    ELSE IF Bug = "pastMuteDropped" /\ ~MutedOn(mutedOn, now) THEN NoDay
    ELSE UpToToday(mutedOn, now)

CaughtUp(now, day) ==
    LET rows  == IF Bug = "dropFreesMuted" /\ MuteAt(now) # mutedOn
                   THEN [m \in Minute |-> [b \in Bells |->
                           IF Withdrawn(now)[m][b] = "muted" THEN "withdrawn"
                           ELSE Withdrawn(now)[m][b]]]
                   ELSE Withdrawn(now)
        bells == LiveBells(now)
        after == [m \in Minute |->
                    IF After(now) < m /\ m <= now
                    THEN RecordBells(rows, m, bells, now, day)
                    ELSE rows[m]]
    IN  IF now = position THEN ring
        ELSE IF Bug # "missedIsStored" THEN after
        ELSE [m \in Minute |-> [b \in Bells |->
                IF m < now /\ after[m][b] = "waiting" THEN "missed" ELSE after[m][b]]]

CatchUp(now) ==
    /\ position' = now
    /\ returnTo' = IF now = position THEN returnTo ELSE ReturnTo(now)

\* The same `UPDATE` saves the mute. At the minute of the last look, it does not run.
MuteAfter(now) == IF now = position THEN mutedOn ELSE MuteAt(now)

(***************************************************************************)
(* The world                                                               *)
(***************************************************************************)

\* The clock shows `to`, after it passed the minutes in `passed`. A minute that the clock left again
\* before Genta looked does not count, unless CountUnseenSetBack asks for it. Nor does the minute
\* that Genta has already caught up with, and goes on from.
ClockMoves(to, passed, truth) ==
    LET begins == CountUnseenSetBack \/ (position < to /\ to # returnTo)
        stay   == IF CountUnseenSetBack THEN Minute ELSE 0..to
        fresh  == IF begins THEN {to} ELSE {}
    IN  /\ clock' = to
        /\ real' = truth
        /\ unseen' = (unseen \cap stay) \cup passed \cup fresh
        /\ unseenTrue' = IF HasRealTime
                           THEN (unseenTrue \cap stay) \cup (IF to = truth THEN fresh ELSE {})
                           ELSE unseenTrue
        /\ UNCHANGED <<leftOut, reached, due, trueMinutes, trulyDue, silenced, mutedRings,
                       mutedEarly>>

\* A minute goes by. Several in a row, with no step of Genta between them, are a sleep.
Tick ==
    /\ LooksAtOnce => position = clock
    /\ clock + 1 \in Minute
    /\ real + 1 \in Minute
    \* An empty battery leaves the clock years behind, so it never runs up to the old position.
    /\ OnlyFarBack /\ clock # real => clock + 1 < Start - Limit
    /\ ClockMoves(clock + 1, {}, IF HasRealTime THEN real + 1 ELSE real)
    /\ UNCHANGED <<speaker, disk, memory, wishes, sounds, wrongBell, quietRings, counts>>

\* Somebody, Windows, or an empty clock battery sets the clock, wrongly or rightly. Of the minutes
\* that a jump forward passes, only those that the clock never reached before count.
SetClock ==
    /\ LooksAtOnce => position = clock
    /\ clockSets < MaxClockSets
    /\ clockSets' = clockSets + 1
    /\ \E to \in Minute \ {clock} :
         /\ OnlyFarBack => to = real \/ to < Start - Limit
         /\ ClockMoves(to, {m \in Minute \ reached : /\ clock < m /\ m < to
                                                     /\ CountUnseenSetBack \/ position < m}, real)
    /\ UNCHANGED <<speaker, disk, memory, wishes, sounds, wrongBell, quietRings, crashes, publishes,
                   ends>>

\* At a look and at every act of the user that catches up first, the bells that the user made live
\* before that act become due in the minutes that count. `day` is the muted day after this step. The
\* minutes before it had the day in `asked`.
BecomeDue(day) ==
    LET \* After a far jump back, the minutes that were too long ago may be recent again.
        again   == IF clock < position - Limit THEN {m \in leftOut : m <= clock} ELSE {}
        counted == unseen \cup again \cup (IF clock < position THEN {clock} ELSE {})
        minutes == {m \in counted : clock - Limit < m}
        truly   == {m \in unseenTrue : clock - Limit < m}
                     \cup (IF HasRealTime /\ clock < position /\ clock = real THEN {clock} ELSE {})
        \* A mute saves the position, so the same day was muted all the way from there to the clock.
        \* A minute that comes again on that way is not due again, but its day is muted.
        passed  == IF clock <= position + Limit THEN {m \in Minute : position < m /\ m <= clock}
                   ELSE {}
    IN  /\ unseen' = {}
        /\ unseenTrue' = {}
        /\ leftOut' = (IF clock < position THEN {} ELSE leftOut) \cup (counted \ minutes)
        /\ reached' = reached \cup minutes
        /\ due' = [m \in Minute |-> IF m \in minutes THEN published[m] ELSE due[m]]
        /\ trueMinutes' = trueMinutes \cup truly
        /\ trulyDue' = [m \in Minute |->
                         IF m \in truly THEN trulyDue[m] \cup published[m] ELSE trulyDue[m]]
        /\ silenced' = silenced \cup {m \in unseen \cup passed \cup {clock} : MutedOn(asked, m)}
                                \cup {m \in {clock} : MutedOn(day, m)}
        /\ LET muted == {<<m, b>> \in Minute \X Bells : ring'[m][b] = "muted"}
           IN  /\ mutedRings' = mutedRings \cup muted
               /\ mutedEarly' = IF HasRealTime
                                  THEN mutedEarly \cup {r \in muted \ mutedRings : real < r[1]}
                                  ELSE mutedEarly

SpeakerChanges ==
    /\ speaker' = ~speaker
    /\ UNCHANGED <<clock, real, disk, memory, ghosts, counts>>

\* Genta dies at any step and starts again. Minutes that pass before the first look are ticks
\* after this step.
CrashAndRestart ==
    /\ crashes < MaxCrashes
    /\ crashes' = crashes + 1
    /\ minute' = NoMinute
    /\ ringer' = Idle
    /\ cutting' = FALSE
    /\ mutedOn' = IF Bug = "muteLostAtRestart" THEN NoDay ELSE mutedOn
    /\ ring' = IF Bug # "claimNotFlushed" THEN ring
               ELSE [m \in Minute |-> [b \in Bells |->
                       IF ring[m][b] = "ringing" THEN "waiting" ELSE ring[m][b]]]
    /\ UNCHANGED <<clock, real, speaker, plans, position, returnTo, audible, ghosts, clockSets,
                   publishes, ends>>

(***************************************************************************)
(* The user                                                                *)
(***************************************************************************)

\* The plans that the user can save. The second line is `saveWeek` in screen.ts: a new week takes the
\* place of a later start that has come by the clock, and leaves the rows alone.
Edits ==
    Plans \cup
    {[draft EXCEPT !.usual = plan.usual,
                   !.later = IF @.from <= Day(clock) THEN NoLater ELSE @] : plan \in Plans}

SaveDraft ==
    /\ HasDraft
    /\ \E plan \in Edits \ {draft} :
         /\ draft' = plan
         /\ live' = IF Bug = "saveGoesLive" THEN plan ELSE live
    /\ edited' = (draft' # live')
    /\ UNCHANGED <<clock, real, speaker, ended, position, returnTo, mutedOn, audible, ring, memory,
                   published, beforeEnd, asked, pressedOn, duties, sounds, wrongBell, quietRings,
                   counts>>

\* `setVolume` writes the volume and no ring.
SetVolume ==
    /\ HasVolume
    /\ audible' = ~audible
    /\ UNCHANGED <<clock, real, speaker, plans, position, returnTo, mutedOn, ring, memory, ghosts,
                   counts>>

\* What the user makes live, in the words of docs/bell-engine.md. Only the rules use it, so it does not
\* share a definition with `BellsOn`.
Promised(plan, m) ==
    LET rows  == {row \in {plan.rows[i] : i \in DOMAIN plan.rows} : Covers(row, Day(m))}
        begun == plan.later.from \in 0..Day(m)
    IN  {b \in Bells :
            /\ \A row \in rows : ~row.off
            /\ \/ \E row \in rows : b \in row.week[m]
               \/ rows = {} /\ b \in (IF begun THEN plan.later.week[m] ELSE plan.usual[m])}

\* A publish of a plan. A past date of a live row that the plan leaves out stays what it was. When the
\* plan has a row of its own for such a date, the design promises nothing, and the engine decides.
PromisedByPublish(plan, m) ==
    LET CoveredIn(rows) == \E i \in DOMAIN rows : Covers(rows[i], Day(m))
        missing == SelectSeq(live.rows, LAMBDA row : row.id \notin IdsOf(plan.rows))
    IN  IF Day(m) >= Day(clock) \/ ~CoveredIn(missing) THEN Promised(plan, m)
        ELSE IF CoveredIn(plan.rows) THEN BellsOn(live', Day(m), m)
        ELSE published[m]

\* One transaction: catch up under the old plan, then replace the plan. The draft gets the same rows.
Publish ==
    /\ publishes < MaxPublishes
    /\ publishes' = publishes + 1
    /\ \E plan \in IF HasDraft THEN {draft} ELSE Plans :
         /\ plan # live \/ ended # NoRow
         /\ live' = WithHistory(plan, Day(clock))
         /\ published' = [m \in Minute |-> PromisedByPublish(plan, m)]
         /\ draft' = live'
    /\ ended' = NoRow
    /\ beforeEnd' = Silent
    /\ edited' = FALSE
    /\ IF Bug = "publishWithoutCatchUp"
         THEN UNCHANGED <<position, returnTo, ring>>
         ELSE ring' = CaughtUp(clock, MuteAt(clock)) /\ CatchUp(clock)
    /\ mutedOn' = IF Bug = "publishLiftsMute" THEN NoDay ELSE MuteAfter(clock)
    /\ asked' = UpToToday(asked, clock)
    /\ BecomeDue(asked)
    /\ UNCHANGED <<clock, real, speaker, audible, memory, pressedOn, sounds, wrongBell, quietRings,
                   clockSets, crashes, ends>>

\* What `endRow` and `undoEnd` share: one transaction that catches up under the old plan first.
ChangeRows(without) ==
    /\ ends < MaxEnds
    /\ ends' = ends + 1
    /\ IF Bug = without
         THEN UNCHANGED <<position, returnTo, ring, mutedOn>>
         ELSE /\ ring' = CaughtUp(clock, MuteAt(clock))
              /\ CatchUp(clock)
              /\ mutedOn' = MuteAfter(clock)
    /\ asked' = UpToToday(asked, clock)
    /\ BecomeDue(asked)
    /\ UNCHANGED <<clock, real, speaker, audible, memory, edited, pressedOn, sounds, wrongBell,
                   quietRings, clockSets, crashes, publishes>>

\* `endRow` in ringRecord.ts, for a live row that covers the date on the clock.
EndRow ==
    /\ \E row \in {live.rows[i] : i \in DOMAIN live.rows} :
         LET today == Day(clock)
             rest  == [live EXCEPT !.rows = SelectSeq(@, LAMBDA other : other.id # row.id)]
         IN  /\ Covers(row, today)
             /\ live' = [live EXCEPT !.rows = EndIn(@, {row.id}, today)]
             /\ draft' = IF Bug = "endKeepsDraft" THEN draft
                         ELSE [draft EXCEPT !.rows = EndIn(@, {row.id}, today)]
             /\ ended' = row
             /\ published' = [m \in Minute |->
                               IF Day(m) < today THEN published[m] ELSE Promised(rest, m)]
             /\ beforeEnd' = published
    /\ ChangeRows("endWithoutCatchUp")

\* `undoEnd` in ringRecord.ts. It does nothing when the draft would have two rows with bells on a date
\* that is not over.
UndoEnd ==
    LET today == Day(clock)
        Back(rows) == <<ended>> \o SelectSeq(rows, LAMBDA row : row.id # ended.id)
        Clash(rows) == \E i, j \in DOMAIN rows :
            /\ i < j /\ ~rows[i].off /\ ~rows[j].off
            /\ today <= rows[i].to /\ today <= rows[j].to
            /\ rows[i].from <= rows[j].to /\ rows[j].from <= rows[i].to
    IN  /\ ended # NoRow
        /\ today <= ended.to
        /\ ~Clash(Back(draft.rows))
        /\ live' = IF Bug = "undoBringsNothingBack" THEN live ELSE [live EXCEPT !.rows = Back(@)]
        /\ draft' = [draft EXCEPT !.rows = Back(@)]
        /\ ended' = NoRow
        /\ published' = beforeEnd
        /\ beforeEnd' = Silent
        /\ ChangeRows("undoWithoutCatchUp")

\* One transaction: catch up under the old mute, mute the bells of this minute that still wait, then
\* keep the date. An unmute catches up and forgets the date.
SetMuted ==
    /\ HasMute
    /\ \E on \in BOOLEAN :
         LET day  == IF on THEN Day(clock) ELSE NoDay
             rows == CaughtUp(clock, IF Bug = "muteBeforeCatchUp" THEN day ELSE MuteAt(clock))
         IN  /\ ring' = [m \in Minute |-> [b \in Bells |->
                    IF on /\ m = clock /\ rows[m][b] = "waiting" /\ Bug # "muteKeepsWaiting"
                      THEN "muted"
                    ELSE IF on /\ m = clock /\ rows[m][b] = "rang" /\ Bug = "muteOverwritesRang"
                      THEN "muted"
                    ELSE IF ~on /\ rows[m][b] = "muted" /\ Bug = "unmuteReturnsMuted" THEN "waiting"
                    ELSE rows[m][b]]]
             /\ mutedOn' = day
             /\ asked' = day
             /\ pressedOn' = IF HasRealTime /\ on THEN pressedOn \cup {Day(real)}
                             ELSE pressedOn
             \* The turn is cut in a step of its own only when a bell could be claimed before that.
             /\ cutting' = (\/ cutting
                            \/ /\ on
                               /\ \/ ringer.step \notin {"idle", "hand"}
                                  \/ minute # NoMinute /\ HasWaiting(ring', minute))
             /\ minute' = IF on /\ ~cutting' /\ Bug # "muteDoesNotCut" THEN NoMinute ELSE minute
             /\ live' = IF ~on /\ Bug = "unmuteGoesLive" THEN draft ELSE live
             /\ BecomeDue(day)
    /\ CatchUp(clock)
    /\ UNCHANGED <<clock, real, speaker, audible, draft, ended, ringer, published, beforeEnd, edited,
                   sounds, wrongBell, quietRings, counts>>

(***************************************************************************)
(* The loop                                                                *)
(***************************************************************************)

\* While no sound has the turn, every `ringing` ring is one that a crash or a failed write left. A
\* sound by hand has the turn too, so it delays this.
WithoutLeftovers(rows) ==
    IF ringer.step # "idle" /\ Bug # "leftoversWhileRinging" THEN rows
    ELSE [m \in Minute |-> [b \in Bells |->
            IF rows[m][b] = "ringing" THEN "interrupted" ELSE rows[m][b]]]

LookAt(now) ==
    /\ ring' = WithoutLeftovers(CaughtUp(now, MuteAt(now)))
    /\ CatchUp(now)
    /\ mutedOn' = MuteAfter(now)
    /\ asked' = UpToToday(asked, clock)
    /\ minute' = now
    \* The bug: a later start is written down when it comes, so a wrong clock makes it permanent.
    /\ live' = IF Bug = "laterIsWrittenDown" /\ live.later.from \in 0..Day(now)
                 THEN [live EXCEPT !.usual = live.later.week, !.later = NoLater]
                 ELSE live
    /\ BecomeDue(asked)
    /\ UNCHANGED <<clock, real, speaker, draft, ended, audible, ringer, cutting, published, beforeEnd,
                   edited, pressedOn, sounds, wrongBell, quietRings, counts>>

Look ==
    \/ LookAt(clock)
    \* The bug: the clock was read before a publish that lands ahead of the catch-up.
    \/ Bug = "clockReadTooEarly" /\ clock - 1 \in Minute /\ LookAt(clock - 1)

\* A `waiting` ring of the minute of the last look gets its turn. That cuts off a bell of another
\* minute, and a sound by hand. The code goes through the rings in order, and here the order is free.
\*
\* The code cuts the older sound first, and the new bell waits until that sound has stopped and its
\* end is written. Both are one step here. While the older sound goes on, this step has not happened,
\* and every other step still can.
Pick ==
    /\ minute # NoMinute
    /\ ringer.step = "idle" \/ ringer.minute # minute
    /\ \E b \in Bells :
         /\ ring[minute][b] = "waiting"
         /\ ringer' = [step |-> "ready", minute |-> minute, bell |-> b]
    /\ ring' = IF ringer.step \notin {"claimed", "playing"} THEN ring
               ELSE [ring EXCEPT ![ringer.minute][ringer.bell] = "interrupted"]
    /\ UNCHANGED <<clock, real, speaker, saved, minute, cutting, ghosts, counts>>

(***************************************************************************)
(* Ringing one bell                                                        *)
(***************************************************************************)

Sound(m, b) ==
    /\ sounded' = sounded \cup {<<m, b>>}
    /\ twice' = (twice \/ <<m, b>> \in sounded)
    /\ early' = IF HasRealTime /\ real < m THEN early \cup {<<m, b>>} ELSE early

\* `ringBell` reads the volume and the clock twice: before it readies the player, and after. The first
\* time changes nothing when the bell may ring, so one step here stands for either time. The code
\* reads the volume just before the clock, and here that is one step. A change of the volume between
\* them does the same as one just after them, because no other step that writes a ring reads it.

\* The player's `ready` succeeds, the volume is above 0, and the clock still shows the minute.
Ready ==
    /\ ringer.step = "ready"
    /\ audible \/ Bug = "claimAtVolumeZero"
    /\ speaker
    /\ clock = ringer.minute
    /\ IF Bug = "soundBeforeClaim"
         THEN /\ ringer' = [ringer EXCEPT !.step = "playing"]
              /\ Sound(ringer.minute, ringer.bell)
         ELSE /\ ringer' = [ringer EXCEPT !.step = "claim"]
              /\ UNCHANGED sounds
    /\ UNCHANGED <<clock, real, speaker, disk, minute, cutting, wishes, duties, wrongBell, quietRings,
                   counts>>

\* The volume is 0 and the clock shows the minute.
FindVolumeZero ==
    /\ ringer.step = "ready"
    /\ ~audible
    /\ clock = ringer.minute \/ Bug = "mutedAfterItsMinute"
    /\ ringer' = [ringer EXCEPT !.step = "mute"]
    /\ UNCHANGED <<clock, real, speaker, disk, minute, cutting, ghosts, counts>>

\* `mute` in ringRecord.ts, one UPDATE from `waiting` to `muted`. The volume and the clock may have
\* changed since the reading.
MuteRing ==
    /\ \/ ringer.step = "mute"
       \/ Bug = "muteTakesRinging" /\ ringer.step = "playing" /\ ~audible
    /\ LET m    == ringer.minute
           b    == ringer.bell
           done == \/ ring[m][b] = "waiting"
                   \/ Bug = "muteTakesRinging" /\ ring[m][b] = "ringing"
       IN  /\ ring' = IF done THEN [ring EXCEPT ![m][b] = "muted"] ELSE ring
           /\ mutedRings' = IF done THEN mutedRings \cup {<<m, b>>} ELSE mutedRings
           /\ mutedEarly' = IF done /\ HasRealTime /\ real < m /\ <<m, b>> \notin mutedRings
                              THEN mutedEarly \cup {<<m, b>>} ELSE mutedEarly
           /\ quietRings' = IF done /\ FALSE \in turnVolumes
                              THEN quietRings \cup {<<m, b>>} ELSE quietRings
    /\ ringer' = Idle
    /\ UNCHANGED <<clock, real, speaker, saved, minute, cutting, wishes, unseen, unseenTrue, leftOut,
                   reached, due, trueMinutes, trulyDue, silenced, sounds, wrongBell, counts>>

\* Nothing can play, or the minute is over. The ring stays `waiting` and the turn ends.
LeaveWaiting ==
    /\ ringer.step = "ready"
    /\ ~speaker \/ clock # ringer.minute
    /\ ringer' = Idle
    /\ UNCHANGED <<clock, real, speaker, disk, minute, cutting, ghosts, counts>>

\* One UPDATE from `waiting` to `ringing`. When it changes no row, the bell stays silent.
Claim ==
    /\ ringer.step = "claim"
    /\ LET m == ringer.minute
           b == ringer.bell
       IN IF \/ ring[m][b] = "waiting"
             \/ ring[m][b] = "muted" /\ Bug = "mutedIsClaimed"
             \/ Bug = "claimUnchecked"
            THEN /\ ring' = [ring EXCEPT ![m][b] = "ringing"]
                 /\ ringer' = [ringer EXCEPT !.step = "claimed"]
                 /\ wrongBell' = (wrongBell \/ b \notin due[m])
            ELSE /\ ringer' = Idle
                 /\ UNCHANGED <<ring, wrongBell>>
    /\ UNCHANGED <<clock, real, speaker, saved, minute, cutting, wishes, duties, sounds, quietRings,
                   counts>>

Finish(state) ==
    /\ ring' = [ring EXCEPT ![ringer.minute][ringer.bell] = state]
    /\ ringer' = Idle

Play ==
    /\ ringer.step = "claimed"
    /\ IF speaker
         THEN /\ Sound(ringer.minute, ringer.bell)
              /\ ringer' = [ringer EXCEPT !.step = "playing"]
              /\ UNCHANGED ring
         ELSE /\ Finish("failed")
              /\ UNCHANGED sounds
    /\ UNCHANGED <<clock, real, speaker, saved, minute, cutting, wishes, duties, wrongBell, quietRings,
                   counts>>

\* The sound ends. When its end cannot be written, the row still says `ringing`.
PlayEnds ==
    /\ ringer.step = "playing"
    /\ \E state \in {IF speaker THEN "rang" ELSE "failed", "ringing"} : Finish(state)
    /\ UNCHANGED <<clock, real, speaker, saved, minute, cutting, ghosts, counts>>

(***************************************************************************)
(* The turn is cut, or the user takes it                                   *)
(***************************************************************************)

\* Whatever has the turn ends. The end of a bell may not get written, as in PlayEnds. The bells of
\* the minute that still wait get their turn again at the next look.
CutTurn(end) ==
    /\ ringer' = Idle
    /\ minute' = NoMinute
    /\ \E state \in {end, "ringing"} :
         ring' = IF ringer.step \notin {"claimed", "playing"} THEN ring
                 ELSE [ring EXCEPT ![ringer.minute][ringer.bell] = state]

\* After the mute is on disk, Genta cuts the scheduled bell. A sound by hand plays on.
CutForMute ==
    /\ cutting
    /\ cutting' = FALSE
    /\ IF Bug = "muteDoesNotCut" THEN UNCHANGED <<ring, minute, ringer>>
       ELSE IF ringer.step = "hand" THEN minute' = NoMinute /\ UNCHANGED <<ring, ringer>>
       ELSE CutTurn("interrupted")
    /\ UNCHANGED <<clock, real, speaker, saved, ghosts, counts>>

Stop ==
    /\ ByHand
    /\ ringer.step # "idle"
    /\ CutTurn(IF Bug = "stopTakesClaimBack" THEN "waiting" ELSE "interrupted")
    /\ UNCHANGED <<clock, real, speaker, saved, cutting, ghosts, counts>>

\* `ringNow` does nothing while a minute has its turn. The model lets it start whenever no bell is in
\* hand, also between two tries of a bell, so it tries more orders than the code can take.
RingNow ==
    /\ ByHand
    /\ ringer.step = "idle"
    /\ ringer' = [Idle EXCEPT !.step = "hand"]
    /\ UNCHANGED <<clock, real, speaker, disk, minute, cutting, ghosts, counts>>

HandEnds ==
    /\ ringer.step = "hand"
    /\ ringer' = Idle
    /\ UNCHANGED <<clock, real, speaker, disk, minute, cutting, ghosts, counts>>

(***************************************************************************)

Init ==
    \* Genta has just looked at the clock for the first time.
    /\ clock = Start /\ real = Start /\ position = Start /\ minute = Start
    /\ returnTo = NoMinute
    /\ mutedOn = NoDay /\ asked = NoDay /\ pressedOn = {} /\ cutting = FALSE
    /\ silenced = {} /\ mutedRings = {} /\ mutedEarly = {} /\ quietRings = {} /\ turnVolumes = {}
    /\ audible = TRUE
    /\ speaker \in BOOLEAN
    /\ live \in Plans /\ draft = live /\ ended = NoRow
    /\ published = [m \in Minute |-> Promised(live, m)] /\ beforeEnd = Silent /\ edited = FALSE
    /\ ring = [m \in Minute |-> [b \in Bells |->
                IF m = Start /\ b \in LiveBells(m)[m] THEN "waiting" ELSE "none"]]
    /\ ringer = Idle
    /\ unseen = {} /\ unseenTrue = {} /\ leftOut = {}
    \* The time before the first look counts as over.
    /\ reached = 0..Start
    /\ due = [m \in Minute |-> IF m = Start THEN published[m] ELSE {}]
    /\ trueMinutes = IF HasRealTime THEN {Start} ELSE {}
    /\ trulyDue = IF HasRealTime THEN due ELSE [m \in Minute |-> {}]
    /\ sounded = {} /\ early = {}
    /\ twice = FALSE /\ wrongBell = FALSE
    /\ clockSets = 0 /\ crashes = 0 /\ publishes = 0 /\ ends = 0

\* Kept for the rules, after every step. A reading ends the step "ready", so a later change of the
\* volume does not count.
WatchVolume ==
    turnVolumes' =
        IF ~HasVolume \/ ringer'.step \in {"idle", "hand"} THEN {}
        ELSE IF ringer'.step # "ready" THEN turnVolumes
        ELSE (IF ringer' = ringer THEN turnVolumes ELSE {})
               \cup (IF clock' = ringer'.minute THEN {audible'} ELSE {})

Next ==
    /\ \/ Tick \/ SetClock \/ SpeakerChanges \/ CrashAndRestart
       \/ SaveDraft \/ Publish \/ EndRow \/ UndoEnd
       \/ SetMuted \/ SetVolume \/ CutForMute \/ Stop \/ RingNow \/ HandEnds
       \/ Look \/ Pick \/ Ready \/ FindVolumeZero \/ MuteRing \/ LeaveWaiting \/ Claim
       \/ Play \/ PlayEnds
    /\ WatchVolume

\* Two states that differ only in what no later step reads count as one state for TLC. How a
\* claimed ring ended is never read again. The speaker is read only while a bell needs it, and it
\* can change at any time.
View ==
    <<clock, real, saved, memory, ghosts, turnVolumes, counts,
      speaker \/ ringer.step \in {"idle", "claim", "mute", "hand"},
      [m \in Minute |-> [b \in Bells |->
          IF ring[m][b] \in {"rang", "interrupted", "failed"} THEN "over" ELSE ring[m][b]]]>>

Spec == Init /\ [][Next]_vars

(***************************************************************************)
(* Rule 1. A bell never rings twice.                                       *)
(***************************************************************************)

NeverTwice == ~twice

\* For RenamedWeeks, where bell 2 is bell 1 under a new name.
NeverTwiceUnderANewName == \A m \in Minute : ~({<<m, 1>>, <<m, 2>>} \subseteq sounded)

\* A ring that was ever recorded as muted, for either reason, makes no sound, before that or after it.
MutedNeverSounds == mutedRings \cap sounded = {}

\* The same for RenamedWeeks. A muted bell does not sound under its other name either.
MutedNeverSoundsUnderANewName ==
    \A m \in Minute : \A b \in {1, 2} : <<m, b>> \in mutedRings => <<m, 3 - b>> \notin sounded

\* Once a mute has done its work, no bell of the muted day rings. Only an unmute, a mute of another
\* day, or a look at an earlier date ends the mute.
SilentWhenMuted ==
    (ringer.step \in {"claimed", "playing"} /\ ~cutting) => ~MutedOn(asked, ringer.minute)

\* No sound starts before its claim is on disk.
ClaimedBeforeSound ==
    ringer.step = "playing" => ring[ringer.minute][ringer.bell] = "ringing"

(***************************************************************************)
(* Rule 2. A bell that did not ring is recorded.                           *)
(*                                                                         *)
(* The rules speak about the moments when Genta has caught up with the     *)
(* clock. Between a minute and the next look, the record may be behind.    *)
(***************************************************************************)

HasCaughtUp == position = clock

\* By the clock. A bell was due when the clock last reached its minute, if the bell was then in
\* the bells that the user made live, and the minute was in the last 31 days when Genta next looked.
\* Each due bell has a row, whatever happened to it.
Recorded ==
    HasCaughtUp =>
        \A m \in Minute : (clock - Limit < m /\ m <= clock) =>
            \A b \in due[m] : ring[m][b] # "none"

\* The other way round. Genta writes a row, or gives a withdrawn one its chance again, only for a bell
\* that the user made live for that minute, and only once the clock has reached it. So a day off, or a
\* minute without a bell in a stretch, never gets a row that says that a bell was missed.
OnlyDueBellsRecorded ==
    [][\A m \in Minute, b \in Bells :
          (ring[m][b] \in {"none", "withdrawn"} /\ ring'[m][b] # ring[m][b]) =>
              m <= clock /\ b \in published[m]]_vars

\* The reason is true. A ring says `muted` only when the clock showed its minute while the user had
\* that day muted, or when the volume was 0 in the bell's turn while the clock showed its minute.
MutedMeansMuted == \A r \in mutedRings : r[1] \in silenced \/ r \in quietRings

\* A bell that was missed stays missed. A ring that is already there becomes `muted` only while the
\* clock shows its minute, or by the write that follows a reading of volume 0.
MissedStaysMissed ==
    [][\A m \in Minute, b \in Bells :
          (ring[m][b] \in {"waiting", "withdrawn"} /\ ring'[m][b] = "muted") =>
              m = clock \/ (ringer.step = "mute" /\ ringer.minute = m)]_vars

\* The other way round. A bell that sounds, and later says `rang`, had a volume above 0 in its turn.
SoundIsHeard == HasVolume /\ ringer.step = "playing" => TRUE \in turnVolumes

\* By the true time. A bell was truly due when the clock showed its minute at the true time, and
\* the user had made it live for that minute. Once the clock is right, each of those bells has a row,
\* even when the clock was wrong in between.
NothingForgotten ==
    (HasCaughtUp /\ clock = real) =>
        \A m \in Minute : m <= real =>
            \A b \in trulyDue[m] : ring[m][b] # "none"

\* The other way round. For a minute that Genta saw at its true time, the record names no bell that
\* was not due.
NothingInvented ==
    (HasCaughtUp /\ clock = real) =>
        \A m \in trueMinutes : \A b \in Bells :
            (m <= real /\ ring[m][b] # "none") => b \in trulyDue[m]

\* The same without a true clock, for the minutes before the one on the clock.
NothingAddedToThePast ==
    HasCaughtUp =>
        \A m \in trueMinutes : \A b \in Bells :
            (m < clock /\ ring[m][b] # "none") => b \in trulyDue[m]

\* The same for the first day, and for the bells that the plan has there after a publish or an undo.
\* With LaterChangesSpec, the first day is a past date for that change.
NothingAddedToTheFirstDay ==
    (HasCaughtUp /\ ended = NoRow) =>
        \A m \in trueMinutes : \A b \in published[m] :
            (Day(m) = 0 /\ m < clock /\ ring[m][b] # "none") => b \in trulyDue[m]

\* Not promised by the design. When a minute without bells truly comes, the record names no bell in it.
SilentMinuteShowsNothing ==
    (HasCaughtUp /\ clock = real /\ published[clock] = {}) =>
        \A b \in Bells : ring[clock][b] # "none" => b \in trulyDue[clock]

\* A due bell whose minute is on the clock can still ring, unless its minute already rang or was
\* muted.
GetsItsChance ==
    (HasCaughtUp /\ \A b \in Bells : ring[clock][b] \notin Claimed \cup {"muted"}) =>
        \A b \in due[clock] : ring[clock][b] = "waiting"

\* By the true time, and for a plan that never changes. Once the clock is right, each bell of the
\* last 31 days has a row, even when the clock was wrong at the time of the bell.
NoRealBellLost ==
    (HasCaughtUp /\ clock = real) =>
        \A m \in Minute : (Start < m /\ real - Limit < m /\ m <= real) =>
            \A b \in published[m] : ring[m][b] # "none"

\* The same, for the first 31 days. After a longer gap, a small correction can bring back a minute
\* that the last catch-up found too old to record.
NoRealBellLostEarly == real <= Start + Limit => NoRealBellLost

\* Not promised by the design. No bell is missed while an older sound still plays.
NeverMissedBehindASound ==
    ~(/\ HasCaughtUp /\ speaker /\ ringer.step = "playing"
      /\ \E m \in Minute : ringer.minute < m /\ m < clock /\ HasWaiting(ring, m))

\* Not promised by the design. A ring that says `rang` made its sound in its true minute or later.
RangOnItsDay ==
    (HasCaughtUp /\ clock = real) =>
        \A m \in Minute : \A b \in trulyDue[m] :
            ring[m][b] = "rang" => <<m, b>> \notin early

\* Not promised by the design. While the day is muted, a due bell of the minute on the clock says so,
\* unless its minute already rang.
MutedDaySaysMuted ==
    (/\ HasCaughtUp /\ MutedOn(asked, clock)
     /\ \A b \in Bells : ring[clock][b] \notin Claimed) =>
        \A b \in due[clock] : ring[clock][b] = "muted"

\* Not promised by the design. A bell is not muted for good before its true minute has come.
MutedInItsMinute ==
    (HasCaughtUp /\ clock = real /\ ~MutedOn(asked, clock)) =>
        \A b \in trulyDue[clock] : <<clock, b>> \notin mutedEarly

\* While the clock is right, only a day on which the user muted is silent. The design promises it only
\* when Genta sees an earlier date before the date of a wrong mute really comes, as
\* SeenBeforeThatDate says.
MutedOnlyOnItsDay ==
    (HasCaughtUp /\ clock = real /\ MutedOn(mutedOn, clock)) => Day(clock) \in pressedOn

\* Not promised by the design. A mute lasts for the true day on which the user asked for it.
TrueDayStaysMuted ==
    (/\ HasCaughtUp /\ clock = real /\ asked # NoDay
     /\ Day(clock) \in pressedOn) =>
        ~HasWaiting(ring, clock)

\* The price of dropping a mute for a later date. The user mutes the true day and never unmutes it, as
\* OnlyTrueMutes says, and the day stays silent. The design promises it only while the clock shows no
\* earlier date.
MutedDayStaysSilent ==
    (HasCaughtUp /\ clock = real /\ Day(clock) \in pressedOn) => ~HasWaiting(ring, clock)

(***************************************************************************)
(* Rule 3. Editing changes nothing that rings until the user makes it      *)
(* live, with a publish, by ending a row, or by bringing that row back.    *)
(***************************************************************************)

\* Genta claims a bell only when the bell was due, by the clock and by what the user made live.
OnlyPublishedBellsRing == ~wrongBell

\* While the user has saved nothing, a publish would change nothing. So a publish never brings back a
\* row that ended early, and never ends one that came back.
NothingWaitsUnasked == ~edited => draft = live

\* Not promised by the design. When a row ended early, no true day from then on has it.
EndedRowIsOver ==
    (HasCaughtUp /\ clock = real /\ ended # NoRow) =>
        \A i \in DOMAIN live.rows : live.rows[i].id = ended.id => ~Covers(live.rows[i], Day(real))

\* Not promised by the design, and only for plans that all have a later start. The usual week before it
\* rings until its date has truly come, whatever the user does to the week after it.
OldWeekUntilTheStart ==
    (HasCaughtUp /\ clock = real /\ live.later = NoLater) =>
        \E plan \in Plans : plan.later.from <= Day(real)

(***************************************************************************)
(* Not rules. Each config `can-*` expects one to break, which proves that  *)
(* the model reaches the interesting cases at all.                         *)
(***************************************************************************)

NeverBothBellsRing ==
    ~\E m \in Minute : \A b \in Bells : ring[m][b] = "rang"

\* The clock went past a minute, came back, and then the bell of that minute rang.
NeverRingsAfterCorrection ==
    ~\E m \in Minute, b \in Bells :
        /\ ring[m][b] = "rang" /\ m = clock /\ m = position
        /\ \E later \in reached : later > m /\ due[later] # {}

\* A catch-up from any minute never comes to an unclaimed minute that has a `waiting` ring.
NeverMeetsWaiting ==
    \A m \in Minute :
        (After(clock) < m /\ m <= clock /\ clock # position) =>
            IsOver(ring, m) \/ ~HasWaiting(Withdrawn(clock), m)

\* Bell 2 of a minute rang after bell 1 was cut.
NeverRingsAfterACut ==
    ~\E m \in Minute : ring[m][1] = "interrupted" /\ ring[m][2] = "rang"

NeverRingsAfterAnUnmute ==
    ~\E m, later \in Minute, b \in Bells :
        /\ m \in silenced /\ m < later /\ Day(m) = Day(later)
        /\ ring[later][b] = "rang"

NeverRingsTheDayAfter ==
    ~\E m \in silenced, b \in Bells :
        /\ asked = Day(m) /\ ring[clock][b] = "rang" /\ asked < Day(clock)

NeverPlays == ringer.step # "playing"

\* Bell 2 of a minute rang after volume 0 muted bell 1.
NeverRingsAfterVolumeZero ==
    ~\E m \in Minute : <<m, 1>> \in quietRings /\ ring[m][2] = "rang"

\* The next four are about the calendar. A bell of a row rang.
NeverRingsOnAStretch ==
    ~\E m \in Minute, b \in Bells, i \in DOMAIN live.rows :
        /\ ring[m][b] = "rang" /\ b \in live.rows[i].week[m] /\ b \notin live.usual[m]
        /\ Covers(live.rows[i], Day(m))

\* A bell of the later week rang, and Genta took no step on the day before.
NeverRingsAfterALaterStart ==
    ~\E m \in Minute, b \in Bells :
        /\ ring[m][b] = "rang" /\ b \notin live.usual[m] /\ live.later.from = Day(m)
        /\ \E before \in Minute : /\ Day(before) = Day(m) - 1
                                  /\ HasWaiting(ring, before)

\* A usual bell rang on a day off that ended early, or in a stretch without that bell.
NeverRingsAfterAnEnd ==
    ~\E m \in Minute, b \in Bells :
        /\ ring[m][b] = "rang" /\ Covers(ended, Day(m)) /\ b \notin ended.week[m]

\* The row came back after a bell rang without it. The bell stays in the record.
NeverRingsBeforeAnUndo ==
    ~\E m \in Minute, b \in Bells :
        /\ ring[m][b] = "rang" /\ b \notin published[m] /\ ends = 2 /\ ended = NoRow

\* The user turned the volume up after the reading, and the ring is about to say `muted`.
NeverMutesBehindTheVolume == ~(ringer.step = "mute" /\ audible)

\* The user turned the volume to 0 after the reading, and the bell sounds at the old volume.
NeverClaimsBehindTheVolume == ~(ringer.step = "claimed" /\ ~audible)

\* Action constraints, for the configs that show one kind of clock change alone.
OnlyFarJumps == clockSets' = clockSets \/ clock' < clock - Limit \/ clock + Limit < clock'
OnlyShortSetBacks == clock - Limit <= clock'
StopsOnceSet == clockSets > 0 => clock' = clock
SoundStartsAtOnce == ringer.step \in {"claim", "claimed"} => clock' = clock

\* The user mutes one day at one time, and can unmute it. This keeps a config small.
MutesOnce == asked' \notin {asked, NoDay} => silenced = {}

\* TLC still checks the rules in the first state that an action constraint cuts off. The next five are
\* part of a spec instead, because the rules that they go with may break in that state.
\*
\* The user mutes only while the clock is right, and never unmutes. A look at an earlier date may still
\* drop the mute.
OnlyTrueMutes ==
    /\ pressedOn' # pressedOn => clock = real
    /\ asked # NoDay /\ asked <= Day(clock) => asked' # NoDay
NoEarlierDate == asked # NoDay => asked <= Day(clock')

\* A mute for a date that is still to come is over before that date comes.
SeenBeforeThatDate ==
    (asked # NoDay /\ Day(real) < asked) => Day(real') < asked
\* No midnight passes while the clock is wrong.
RightAtMidnight == clock # real => Day(real') = Day(real)

\* A publish and an undo come on a date after the first one. A row can end early on any date.
ChangesOnALaterDate ==
    (publishes' # publishes \/ (ended # NoRow /\ ended' = NoRow)) => Day(clock) > 0

LaterChangesSpec == Init /\ [][Next /\ ChangesOnALaterDate]_vars
TrueMutesSpec == Init /\ [][Next /\ OnlyTrueMutes]_vars
TrueMutesNeverBehindSpec == Init /\ [][Next /\ OnlyTrueMutes /\ NoEarlierDate]_vars
SeenBeforeThatDateSpec == Init /\ [][Next /\ SeenBeforeThatDate]_vars
RightAtMidnightSpec == Init /\ [][Next /\ RightAtMidnight]_vars

\* Bell 1 ends only by Stop. A scheduled bell gets the turn only from a sound by hand.
OnlyStopEndsBellOne ==
    (ringer.bell = 1 /\ ringer.step = "playing") => (ringer' = ringer \/ Stop)
OnlyCutsSoundsByHand == ringer.step = "idle" => ringer'.step \in {"idle", "hand"}

(***************************************************************************)
(* Plans for the configs. The first ones have the same week on every date. *)
(***************************************************************************)

SameWeek(week) == [usual |-> week, rows |-> <<>>, later |-> NoLater]

EveryWeek == {SameWeek(week) : week \in [Minute -> SUBSET Bells]}

\* The weeks with one ring at most.
SparseWeeks ==
    {plan \in EveryWeek : Cardinality({<<m, b>> \in Minute \X Bells : b \in plan.usual[m]}) <= 1}

Week(rings) == SameWeek([m \in Minute |-> {b \in Bells : <<m, b>> \in rings}])

\* Two bells share a minute. Then one of them is taken out, moved, or joined by another.
SomeWeeks == {
    Week({<<1, 1>>, <<1, 2>>, <<3, 1>>}),
    Week({<<1, 2>>, <<2, 1>>, <<3, 2>>}),
    Week({<<2, 1>>, <<2, 2>>, <<3, 1>>, <<3, 2>>})}

\* A bell in every minute, also in the last one of a day and the first one of the next.
FullWeek == {SameWeek([m \in Minute |-> Bells])}

\* One bell, in the last minute of one of two days.
LastMinuteWeeks == {Week({<<1, 1>>}), Week({<<3, 1>>})}

TwoWeeks == {
    Week({<<1, 1>>, <<1, 2>>, <<2, 1>>}),
    Week({<<1, 2>>, <<2, 1>>, <<2, 2>>})}

RenamedWeeks == {
    Week({<<1, 1>>, <<2, 1>>}),
    Week({<<1, 2>>, <<2, 1>>})}

(***************************************************************************)
(* Plans with a calendar. Every date has the same usual bells, so a date   *)
(* that differs differs because of its row or of the later start.          *)
(***************************************************************************)

\* Bell b in minute t of every day, for each <<t, b>>.
Daily(rings) == [m \in Minute |-> {b \in Bells : <<m % DayLength, b>> \in rings}]

DayOff(id, from, to) == [id |-> id, from |-> from, to |-> to, off |-> TRUE, week |-> Silent]
Stretch(id, from, to, week) == [id |-> id, from |-> from, to |-> to, off |-> FALSE, week |-> week]

\* The usual bell is bell 1, in the first two minutes of a day. A stretch leaves the first one out, and
\* has bell 2 in place of the second. A later week has bell 2 in the first one alone.
Usual == Daily({<<0, 1>>, <<1, 1>>})
Other == Daily({<<1, 2>>})
Later == Daily({<<0, 2>>})

Dated(rows) == [usual |-> Usual, rows |-> rows, later |-> NoLater]
From(day, plan) == [plan EXCEPT !.later = [from |-> day, week |-> Later]]

DayOffPlans == {Dated(<<DayOff(1, 1, 1)>>)}
StretchPlans == {Dated(<<Stretch(1, 1, 1, Other)>>)}
LaterPlans == {From(1, Dated(<<>>))}

\* Every kind of date, and the ways in which they can meet: a day off inside a stretch, a later start
\* on the day before a day off, and one that comes behind a stretch.
DatedPlans == DayOffPlans \cup StretchPlans \cup LaterPlans \cup {
    Dated(<<Stretch(1, 1, 2, Other), DayOff(2, 2, 2)>>),
    From(1, Dated(<<DayOff(1, 2, 2)>>)),
    From(1, Dated(<<Stretch(1, 1, 1, Other)>>))}

\* The first day is a day off, or it is not.
FirstDayOff == {Dated(<<>>), Dated(<<DayOff(1, 0, 0)>>)}

\* A row over all days, and the usual week alone.
LongDayOff == {Dated(<<>>), Dated(<<DayOff(1, 0, 2)>>)}
LongStretch == {Dated(<<>>), Dated(<<Stretch(1, 0, 2, Other)>>)}

\* The same row with other dates, and the same dates with another week.
MovedDayOff == {Dated(<<DayOff(1, 0, 0)>>), Dated(<<DayOff(1, 1, 1)>>)}
UsualOrOther == {Dated(<<>>), [Dated(<<>>) EXCEPT !.usual = Other]}

\* A row, or a later start, that the user adds. It can begin before the date of the publish.
AddedStretch == {Dated(<<>>), Dated(<<Stretch(1, 0, 0, Other)>>)}
AddedStart == {Dated(<<>>), From(0, Dated(<<>>))}

\* Two later starts on the same date, with other weeks before them.
TwoStarts == {From(1, Dated(<<>>)), [From(1, Dated(<<>>)) EXCEPT !.usual = Other]}

\* All kinds of dates in two plans, for the configs with many clock changes.
FewDatedPlans == StretchPlans \cup {From(1, Dated(<<DayOff(1, 2, 2)>>))}
=============================================================================
