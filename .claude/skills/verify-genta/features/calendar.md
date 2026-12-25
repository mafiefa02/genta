# Calendar

A person plans dates that do not follow the usual week: days off, dates with bells of their own, and a later start of another usual week. [docs/screens.md](../../../../docs/screens.md#calendar) explains the contract, and [docs/bell-engine.md](../../../../docs/bell-engine.md#what-rings-on-a-date) what rings. No screen uses it yet, so the page sends the commands through `window.genta`.

## Sub-features

- `day-off`: a bell time of a day off passes in silence. The record has no ring for it, the screen shows none, and no notification comes.
- `end`: a day off ends early, and the next bell rings. The bell that stayed silent before is not missed.
- `undo`: the day off comes back.
- `overlap`: two rows with bells on one date are refused.
- `other-bells`: a date with bells of its own rings them, and not the usual bell of the same minute.

## How to get to it (user POV)

The next screen will have it: **Kalender** above the list of bells, and **Akhiri libur** on the left side of a day off.

## Driving it with smoke.ts

Preconditions: an open window, and no live bells. `checkCalendar` in `smokeCalendar.ts` takes two minutes and does these steps:

- **Overlap.** `SaveCalendar` with two rows with bells for today answers `Overlapping`.
- **Day off.** `SaveCalendar` and `Publish` make today a day off, over usual bells in the next two minutes. The snapshot says `DayOff`, and `next` is after the last date of the row. Fifteen seconds into the first minute, the meter has heard nothing since the publish. The record and the snapshot have no bell in that minute.
- **End.** `EndRow` makes `next` the bell of the second minute. It rings: the meter hears it in its minute, and the record says `rang`. The first minute still has no ring.
- **Undo.** `UndoEnd` answers `Done`, and today is `DayOff` again. The check then publishes an empty week and an empty calendar.

`other-bells` costs no time of its own. `publishBells` in `smokeBells.ts` publishes the bells of [Ring bells](ring-bells.md) as a row for today, with a usual bell in the first of their minutes. Every check there demands exactly one ring per minute, and the ring of the first minute has the name of the row's bell.

## Gotchas

- The harness cannot wait for another date. The first and the last day of a row, midnight, a later start, a computer that was off, and a clock that is set are proven only by the tests, `calendar.test.ts` in `src/bells` and in `src/screen`.
- A row covers today and tomorrow, because a run can pass midnight.
- On macOS nothing measures sound. The run then proves the replies, the snapshots, and the record.
