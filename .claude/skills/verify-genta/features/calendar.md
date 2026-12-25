# Calendar

A person plans dates that do not follow the usual week: days off, dates with bells of their own, and a later start of another usual week. [docs/screens.md](../../../../docs/screens.md#calendar) explains the contract, and [docs/bell-engine.md](../../../../docs/bell-engine.md#what-rings-on-a-date) what rings.

## Sub-features

- `day-off`: a bell time of a day off passes in silence. The record has no ring for it, the screen does not call it missed, and no notification comes.
- `end`: a day off ends early, and the next bell rings. The bell that stayed silent before is not missed.
- `undo`: the day off comes back.
- `overlap`: Genta refuses two rows with bells on one date.
- `other-bells`: a date with bells of its own rings them, and not the usual bell of the same minute.

## How to get to it (user POV)

- **Kalender**, beside **Ubah** above the list of bells, opens the list of dates. Type a date such as `21/1` or `10/3-16/3`, press **Enter**, and type a name. **Tanpa bel** on the row leads to its bells.
- **Akhiri libur sekarang** is on the left side on a day off, and the line below it names the other days that it takes. **Akhiri sekarang** is beside the name of a stretch with other bells, below the clock. **Urungkan** then shows in the bar at the bottom, until midnight.
- **mulai** in the editor of the usual bells takes the date of a later start.

## Driving it with smoke.ts

Preconditions: an open window, and no live bells. `checkCalendar` in `smokeCalendar.ts` takes two minutes and does these steps on the screen:

- **Overlap.** `SaveCalendar` with two rows with bells for today answers `Overlapping`. The script sends it through `window.genta`, because the screen never sends such rows.
- **Day off.** Click **Kalender**, type today and tomorrow as one range, **Enter**, and `Perawatan mesin`. The footer counts the bells of today that will not ring. **Berlakukan** makes it live. The heading is **Hari ini libur**, and `next` is after the last date. Fifteen seconds into the minute of the first usual bell, the meter has heard nothing, the record and the snapshot have no bell in that minute, and the page has no alert and no word such as **Terlewat**.
- **End.** Click **Akhiri libur sekarang**. The bar says that the days after today ended too. The heading becomes the time of the second bell. It rings: the meter hears it in its minute, and the record says `rang`. The first minute still has no ring.
- **Undo.** Click **Urungkan**. The heading is **Hari ini libur** again. Today stays a day off for the next check.

`other-bells` has no minute of its own. `typeBellsOfToday` opens **Tanpa bel** on that row, finds the copy of the usual bell, checks that **Berlakukan** is off because nobody has taken that copy yet, and types the bells of [Ring bells](ring-bells.md) in its place. Every check there demands exactly one ring per minute, and the ring of the first minute has the name of the typed bell.

The pictures are `calendar-list`, `day-off`, `day-off-ended`, and `other-bells`.

## Gotchas

- The harness cannot wait for another date. The first and the last day of a row, midnight, a later start, a computer that was off, and a clock that is set are proven only by the tests: `calendar.test.ts` in `src/bells` and in `src/screen`, and `Calendar.play.test.ts` in `apps/ui`.
- A row covers today and tomorrow, because a run can pass midnight.
- The check finds the row by its name, so `typeBellsOfToday` needs the day off that `checkCalendar` leaves behind.
- Typing five bells needs 40 seconds of a minute. With less, the check waits for the next minute.
- On macOS nothing measures sound. The run then proves the screen, the snapshots, and the record.
