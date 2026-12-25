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
EXTENDS Integers, FiniteSets

CONSTANTS
    Minutes,            \* how many minutes there are
    Bells,              \* bell numbers
    Weeks,              \* the weeks that can go live
    Start,              \* the minute of the first look
    Limit,              \* how far a catch-up reaches. It stands for HISTORY_DAYS, 31 days.
    MaxClockSets,       \* how often somebody sets the clock, to any minute
    MaxCrashes,         \* how often Genta dies and starts again
    MaxPublishes,       \* how often a week goes live
    HasRealTime,        \* TRUE: follow the true time, for the rules that need it
    OnlyFarBack,        \* TRUE: the clock is only ever set right, or back by more than Limit
    CountUnseenSetBack, \* TRUE: ask more of Genta than it can see. See Tick.
    LooksAtOnce,        \* TRUE: Genta looks after every move of the clock, so it never sleeps
    HasDraft,           \* TRUE: a week is saved first, and publish copies what was saved
    DayLength,          \* how many minutes a day has. 0: nobody mutes a day.
    ByHand,             \* TRUE: the user rings by hand and presses Stop, as often as they like
    Bug                 \* "none", or the name of one deliberate bug

Minute == 0..(Minutes - 1)
NoMinute == -1
NoDay == -1

VARIABLES
    \* The world
    clock, real, speaker,
    \* On disk: the saved schedule, the `engine` row, and the `ring` table
    draft, live, position, returnTo, mutedOn, ring,
    \* In memory: the minute whose bells have their turn since the last look, the bell that Genta is
    \* working on, and TRUE between the write of a mute and the cut of the bell that rings
    minute, ringer, cutting,
    \* Kept for the rules only. Genta never reads them.
    published,  \* the last week that the user published
    asked,      \* the day that the user muted, until an unmute or a mute of another day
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
    sounded,    \* the rings that made a sound
    twice,      \* TRUE once a ring made a second sound
    wrongBell,  \* TRUE once Genta claimed a bell that was not due
    early,      \* the rings that made their sound before their true minute
    \* Counts that keep the model finite
    clockSets, crashes, publishes

saved  == <<draft, live, position, returnTo, mutedOn>>
disk   == <<saved, ring>>
memory == <<minute, ringer, cutting>>
wishes == <<published, asked, pressedOn>>
duties == <<unseen, unseenTrue, leftOut, reached, due, trueMinutes, trulyDue, silenced, mutedRings,
            mutedEarly>>
sounds == <<sounded, twice, early>>
ghosts == <<wishes, duties, sounds, wrongBell>>
counts == <<clockSets, crashes, publishes>>
vars   == <<clock, real, speaker, disk, memory, ghosts, counts>>

\* "none" means that the table has no row. Besides these four, a row can be "waiting", "withdrawn",
\* or "muted". "missed" exists only in a deliberate bug.
Claimed == {"ringing", "rang", "interrupted", "failed"}

Idle == [step |-> "idle", minute |-> NoMinute, bell |-> 0]

\* The date is what mutes a bell, so the day after a muted day is not muted.
MutedOn(day, m) == day # NoDay /\ m \div DayLength = day

\* A minute that rang, tried to, or was muted. It never rings again.
IsOver(rows, m) == \E b \in Bells : rows[m][b] \notin {"none", "waiting", "withdrawn"}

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

\* One minute that the catch-up at `now` covers, under a week, while `day` is muted. A withdrawn ring
\* gets its chance again. In a past minute that means that it was missed, on a muted day too.
RecordBells(rows, m, week, now, day) ==
    [b \in Bells |->
        IF b \notin week[m] THEN rows[m][b]
        ELSE IF IsOver(rows, m)
            THEN IF rows[m][b] # "none" \/ Bug = "claimedMinuteSkipped" THEN rows[m][b]
                 ELSE IF Bug = "claimedMinuteRingsNewBell" THEN "waiting"
                 ELSE "withdrawn"
        ELSE IF HasWaiting(rows, m) /\ Bug # "waitingMinuteRefilled" THEN rows[m][b]
        ELSE IF rows[m][b] = "withdrawn" /\ m # now /\ Bug # "missedBecomesMuted" THEN "waiting"
        ELSE IF MutedOn(day, m) \/ (Bug = "muteNeverEnds" /\ day # NoDay) THEN "muted"
        ELSE "waiting"]

CaughtUp(now, day) ==
    LET rows  == Withdrawn(now)
        after == [m \in Minute |->
                    IF After(now) < m /\ m <= now
                    THEN RecordBells(rows, m, live, now, day)
                    ELSE rows[m]]
    IN  IF now = position THEN ring
        ELSE IF Bug # "missedIsStored" THEN after
        ELSE [m \in Minute |-> [b \in Bells |->
                IF m < now /\ after[m][b] = "waiting" THEN "missed" ELSE after[m][b]]]

CatchUp(now) ==
    /\ position' = now
    /\ returnTo' = IF now = position THEN returnTo ELSE ReturnTo(now)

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
    /\ UNCHANGED <<speaker, disk, memory, wishes, sounds, wrongBell, counts>>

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
    /\ UNCHANGED <<speaker, disk, memory, wishes, sounds, wrongBell, crashes, publishes>>

\* At a look, a publish, or a mute, the bells of the published week become due in the minutes that
\* count. `day` is the muted day after this step. The minutes before it had the day in `asked`.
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
    /\ UNCHANGED <<clock, real, speaker, draft, live, position, returnTo, ghosts, clockSets,
                   publishes>>

(***************************************************************************)
(* The user                                                                *)
(***************************************************************************)

SaveDraft ==
    /\ HasDraft
    /\ \E week \in Weeks \ {draft} :
         /\ draft' = week
         /\ live' = IF Bug = "saveGoesLive" THEN week ELSE live
    /\ UNCHANGED <<clock, real, speaker, position, returnTo, mutedOn, ring, memory, ghosts, counts>>

\* One transaction: catch up under the old week, then replace the week.
Publish ==
    /\ publishes < MaxPublishes
    /\ publishes' = publishes + 1
    /\ \E week \in Weeks \ {live} :
         /\ HasDraft => week = draft
         /\ live' = week
         /\ published' = week
         /\ draft' = week
    /\ IF Bug = "publishWithoutCatchUp"
         THEN UNCHANGED <<position, returnTo, ring>>
         ELSE ring' = CaughtUp(clock, mutedOn) /\ CatchUp(clock)
    /\ mutedOn' = IF Bug = "publishLiftsMute" THEN NoDay ELSE mutedOn
    /\ BecomeDue(asked)
    /\ UNCHANGED <<clock, real, speaker, memory, asked, pressedOn, sounds, wrongBell, clockSets,
                   crashes>>

\* One transaction: catch up under the old mute, mute the bells of this minute that still wait, then
\* keep the date. An unmute catches up and forgets the date.
SetMuted ==
    /\ DayLength # 0
    /\ \E on \in BOOLEAN :
         LET day  == IF on THEN clock \div DayLength ELSE NoDay
             rows == CaughtUp(clock, IF Bug = "muteBeforeCatchUp" THEN day ELSE mutedOn)
         IN  /\ ring' = [m \in Minute |-> [b \in Bells |->
                    IF on /\ m = clock /\ rows[m][b] = "waiting" /\ Bug # "muteKeepsWaiting"
                      THEN "muted"
                    ELSE IF on /\ m = clock /\ rows[m][b] = "rang" /\ Bug = "muteOverwritesRang"
                      THEN "muted"
                    ELSE IF ~on /\ rows[m][b] = "muted" /\ Bug = "unmuteReturnsMuted" THEN "waiting"
                    ELSE rows[m][b]]]
             /\ mutedOn' = day
             /\ asked' = day
             /\ pressedOn' = IF HasRealTime /\ on THEN pressedOn \cup {real \div DayLength}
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
    /\ UNCHANGED <<clock, real, speaker, draft, ringer, published, sounds, wrongBell, counts>>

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
    /\ ring' = WithoutLeftovers(CaughtUp(now, mutedOn))
    /\ CatchUp(now)
    /\ minute' = now
    /\ BecomeDue(asked)
    /\ UNCHANGED <<clock, real, speaker, draft, live, mutedOn, ringer, cutting, wishes, sounds,
                   wrongBell, counts>>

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

\* The player's `ready` succeeds, and the clock still shows the minute.
Ready ==
    /\ ringer.step = "ready"
    /\ speaker
    /\ clock = ringer.minute
    /\ IF Bug = "soundBeforeClaim"
         THEN /\ ringer' = [ringer EXCEPT !.step = "playing"]
              /\ Sound(ringer.minute, ringer.bell)
         ELSE /\ ringer' = [ringer EXCEPT !.step = "claim"]
              /\ UNCHANGED sounds
    /\ UNCHANGED <<clock, real, speaker, disk, minute, cutting, wishes, duties, wrongBell, counts>>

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
    /\ UNCHANGED <<clock, real, speaker, saved, minute, cutting, wishes, duties, sounds, counts>>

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
    /\ UNCHANGED <<clock, real, speaker, saved, minute, cutting, wishes, duties, wrongBell, counts>>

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
    /\ silenced = {} /\ mutedRings = {} /\ mutedEarly = {}
    /\ speaker \in BOOLEAN
    /\ live \in Weeks /\ draft = live /\ published = live
    /\ ring = [m \in Minute |-> [b \in Bells |->
                IF m = Start /\ b \in live[m] THEN "waiting" ELSE "none"]]
    /\ ringer = Idle
    /\ unseen = {} /\ unseenTrue = {} /\ leftOut = {}
    \* The time before the first look counts as over.
    /\ reached = 0..Start
    /\ due = [m \in Minute |-> IF m = Start THEN live[m] ELSE {}]
    /\ trueMinutes = IF HasRealTime THEN {Start} ELSE {}
    /\ trulyDue = IF HasRealTime THEN due ELSE [m \in Minute |-> {}]
    /\ sounded = {} /\ early = {}
    /\ twice = FALSE /\ wrongBell = FALSE
    /\ clockSets = 0 /\ crashes = 0 /\ publishes = 0

Next ==
    \/ Tick \/ SetClock \/ SpeakerChanges \/ CrashAndRestart
    \/ SaveDraft \/ Publish \/ SetMuted \/ CutForMute \/ Stop \/ RingNow \/ HandEnds
    \/ Look \/ Pick \/ Ready \/ LeaveWaiting \/ Claim \/ Play \/ PlayEnds

\* Two states that differ only in what no later step reads count as one state for TLC. How a
\* claimed ring ended is never read again. The speaker is read only while a bell needs it, and it
\* can change at any time.
View ==
    <<clock, real, saved, memory, ghosts, counts,
      speaker \/ ringer.step \in {"idle", "claim", "hand"},
      [m \in Minute |-> [b \in Bells |->
          IF ring[m][b] \in {"rang", "interrupted", "failed"} THEN "over" ELSE ring[m][b]]]>>

Spec == Init /\ [][Next]_vars

(***************************************************************************)
(* Rule 1. A bell never rings twice.                                       *)
(***************************************************************************)

NeverTwice == ~twice

\* For RenamedWeeks, where bell 2 is bell 1 under a new name.
NeverTwiceUnderANewName == \A m \in Minute : ~({<<m, 1>>, <<m, 2>>} \subseteq sounded)

\* A ring that was ever recorded as muted makes no sound, before that or after it.
MutedNeverSounds == mutedRings \cap sounded = {}

\* The same for RenamedWeeks. A muted bell does not sound under its other name either.
MutedNeverSoundsUnderANewName ==
    \A m \in Minute : \A b \in {1, 2} : <<m, b>> \in mutedRings => <<m, 3 - b>> \notin sounded

\* Once a mute has done its work, no bell of the muted day rings.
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
\* the published week, and the minute was in the last 31 days when Genta next looked. Each due bell
\* has a row, whatever happened to it.
Recorded ==
    HasCaughtUp =>
        \A m \in Minute : (clock - Limit < m /\ m <= clock) =>
            \A b \in due[m] : ring[m][b] # "none"

\* The reason is true. A ring says `muted` only when the clock showed its minute while the user had
\* that day muted.
MutedMeansMuted == \A r \in mutedRings : r[1] \in silenced

\* By the true time. A bell was truly due when the clock showed its minute at the true time, and
\* the bell was in the published week. Once the clock is right, each of those bells has a row,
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

\* A due bell whose minute is on the clock can still ring, unless its minute already rang or was
\* muted.
GetsItsChance ==
    (HasCaughtUp /\ \A b \in Bells : ring[clock][b] \notin Claimed \cup {"muted"}) =>
        \A b \in due[clock] : ring[clock][b] = "waiting"

\* By the true time, and for a week that never changes. Once the clock is right, each bell of the
\* last 31 days has a row, even when the clock was wrong at the time of the bell.
NoRealBellLost ==
    (HasCaughtUp /\ clock = real) =>
        \A m \in Minute : (Start < m /\ real - Limit < m /\ m <= real) =>
            \A b \in live[m] : ring[m][b] # "none"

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

\* Not promised by the design. While the clock is right, only a day on which the user muted is
\* silent.
MutedOnlyOnItsDay ==
    (HasCaughtUp /\ clock = real /\ MutedOn(asked, clock)) => clock \div DayLength \in pressedOn

\* Not promised by the design. A mute lasts for the true day on which the user asked for it.
TrueDayStaysMuted ==
    (/\ HasCaughtUp /\ clock = real /\ asked # NoDay
     /\ clock \div DayLength \in pressedOn) =>
        ~HasWaiting(ring, clock)

(***************************************************************************)
(* Rule 3. Editing changes nothing that rings until the user publishes.    *)
(***************************************************************************)

\* Genta claims a bell only when the bell was due, by the clock and the published week.
OnlyPublishedBellsRing == ~wrongBell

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
        /\ m \in silenced /\ m < later /\ m \div DayLength = later \div DayLength
        /\ ring[later][b] = "rang"

NeverRingsTheDayAfter ==
    ~\E m \in silenced, b \in Bells :
        /\ asked = m \div DayLength /\ ring[clock][b] = "rang" /\ asked < clock \div DayLength

NeverPlays == ringer.step # "playing"

\* Action constraints, for the configs that show one kind of clock change alone.
OnlyFarJumps == clockSets' = clockSets \/ clock' < clock - Limit \/ clock + Limit < clock'
OnlyShortSetBacks == clock - Limit <= clock'
StopsOnceSet == clockSets > 0 => clock' = clock
SoundStartsAtOnce == ringer.step \in {"claim", "claimed"} => clock' = clock

\* The user mutes one day at one time, and can unmute it. This keeps a config small.
MutesOnce == asked' \notin {asked, NoDay} => silenced = {}

\* Bell 1 ends only by Stop. A scheduled bell gets the turn only from a sound by hand.
OnlyStopEndsBellOne ==
    (ringer.bell = 1 /\ ringer.step = "playing") => (ringer' = ringer \/ Stop)
OnlyCutsSoundsByHand == ringer.step = "idle" => ringer'.step \in {"idle", "hand"}

(***************************************************************************)
(* Weeks for the configs.                                                  *)
(***************************************************************************)

EveryWeek == [Minute -> SUBSET Bells]

\* The weeks with one ring at most.
SparseWeeks == {week \in EveryWeek : Cardinality({<<m, b>> \in Minute \X Bells : b \in week[m]}) <= 1}

Week(rings) == [m \in Minute |-> {b \in Bells : <<m, b>> \in rings}]

\* Two bells share a minute. Then one of them is taken out, moved, or joined by another.
SomeWeeks == {
    Week({<<1, 1>>, <<1, 2>>, <<3, 1>>}),
    Week({<<1, 2>>, <<2, 1>>, <<3, 2>>}),
    Week({<<2, 1>>, <<2, 2>>, <<3, 1>>, <<3, 2>>})}

\* A bell in every minute, also in the last one of a day and the first one of the next.
FullWeek == {[m \in Minute |-> Bells]}

TwoWeeks == {
    Week({<<1, 1>>, <<1, 2>>, <<2, 1>>}),
    Week({<<1, 2>>, <<2, 1>>, <<2, 2>>})}

RenamedWeeks == {
    Week({<<1, 1>>, <<2, 1>>}),
    Week({<<1, 2>>, <<2, 1>>})}
=============================================================================
