# Ring bells

Genta rings each bell of the live plan in its minute, once, and records what happened. The rules are in [docs/bell-engine.md](../../../../docs/bell-engine.md).

## Sub-features

- `ring`: a published bell sounds in its minute, and its record says `rang`.
- `once`: a restart in the same minute makes no second sound and adds no second ring.
- `cut`: a quit during a bell records it as `interrupted`.
- `no-speaker`: a bell whose whole minute had no speaker is `missed`, with the problem `no-speaker`.
- `zone`: the engine follows a new Windows time zone without a restart.
- `kept`: the record survives a quit and a start.

## How to get to it (user POV)

Leave Genta running until the time of a bell. [Use the screen](use-the-screen.md) publishes bells as a user does.

## Driving it with smoke.ts

Preconditions: Genta runs with an open window, today is the day off that `checkCalendar` leaves behind, and on Windows a speaker is on.

- **Publish.** `checkBells` in `smokeBells.ts` types the bells on the screen, through `typeBellsOfToday` in `smokeCalendar.ts`. They are the bells of a [row of the calendar](calendar.md) for today, with one bell in each of the next three minutes. A usual bell shares the first minute and must stay silent. On Windows, two more follow after five and eight minutes, for the [warnings](warnings.md).
- **Ring.** Wait for the first minute. The first sound comes after the minute starts, and `report` shows one ring with `rang`. The page then gets an update in which the bell has the status `rang`.
- **Restart.** Click **Keluar** in the tray and start Genta in the same minute. The meter stays silent until the next bell, and the record still has one ring.
- **Cut.** Click **Keluar** two seconds into the second bell. After the start, its ring is `interrupted`, and the meter stays silent.
- **Lose the speaker.** Turn the speakers off before the third minute, and on after the fourth bell is lost too. `withoutSpeakers` turns them on also when a check fails. Both rings are `missed` with `no-speaker`, and no late sound follows.
- **Change the zone.** `checkTimeZone` runs `tzutil /s` against a Genta that has only been in the tray. `clock` shows the minute of the new zone.

## Gotchas

- The engine looks at the clock at least every five seconds. Wait longer than that before you call a silence proven.
- The harness needs a restart to end inside the bell's minute. It fails with "The restart missed the bell's minute" when the computer is too slow.
- The minute before a bell opens a hidden window for a moment, to warm the player. DevTools lists it as a page. `openPage` looks only for the page of the main window.
- Test the time zone on a Genta that has only been in the tray. Chromium hears of a new zone only after it has loaded a page, so an open window hides a fault in `followTimeZone.ts`.
