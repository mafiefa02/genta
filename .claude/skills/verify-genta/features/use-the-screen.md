# Use the screen

A person sets up and controls Genta from its one window. [docs/screens.md](../../../../docs/screens.md) explains what the screen gets and sends.

## Sub-features

- `first-run`: a new Genta shows **Belum ada bel** and no bells.
- `edit`: bells typed into the screen go live with **Berlakukan**, and ring.
- `by-hand`: **Bunyikan bel** rings at once and turns into **Hentikan bel**, which silences it.
- `mute`: **Senyapkan hari ini** silences the bells of today until **Batalkan senyap**.
- `waiting-edit`: an edit that is not live survives a closed window and changes nothing that rings.
- `no-speaker`: the left panel turns red while the speaker is gone.
- `theme`: the page follows the light or dark mode of Windows, and has the background of the window.

## How to get to it (user POV)

Open the window from the tray icon.

## Driving it with smoke.ts

Preconditions: a new profile for `checkFirstRun`, and no bells for `checkScreen`. Both are in `smokeScreen.ts`.

- **Look at the first run.** The heading is **Belum ada bel**, and the page has no list item.
- **Switch light and dark.** The background of the page equals `PAGE_BACKGROUND`, which the window paints before the page loads. On Windows, `screen.windowBackground` hides the page for a moment and reads the color of the window behind it. On macOS, DevTools pretends the mode to the page, so nothing checks the window.
- **Ring by hand.** Click **Bunyikan bel**, then **Hentikan bel**. The meter hears the bell, and then nothing.
- **Type three bells** for the next minutes, pick today, and click **Berlakukan**. The first one rings in its minute.
- **Mute.** Click **Senyapkan hari ini** before the second bell. The meter hears nothing, and the record says `muted`.
- **Leave an edit.** Click **Ubah**, remove the third bell, close the window, and open it again. **Lanjutkan** and **Buang** are there. Click **Batalkan senyap**, and the third bell still rings.
- **Lose the speaker.** `checkSpeakerGone` opens the window in the minute of the bell that has no speaker. The alert names the speaker, and the panel loses its red after the speaker returns.

## Gotchas

- The status of a bell comes from the snapshot. The list proves only that the row of that bell changed, so new words for a status break no check.
- `Snapshot.today` can say `coming` for a bell of a muted day, so the row changes at the mute and the status changes in the minute.
- The three bells must be bells of one day. In the last minutes before midnight, the check waits for the new day. That takes up to four minutes.
- `openScreen` makes the page behave as if its window had the focus, because Windows can keep the window of a script in the back.
