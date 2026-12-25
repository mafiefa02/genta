# Use the screen

A person sets up and controls Genta from its one window. [docs/screens.md](../../../../docs/screens.md) explains what the screen gets and sends.

## Sub-features

- `first-run`: a new Genta shows **Belum ada bel** and no bells.
- `empty-time`: **Enter** in an empty time makes the footer say **Isi jam bel ini.** and saves nothing.
- `first-day`: a bell whose time was over when it went live stays in the list as a quiet row without a mark. The bell after it rings.
- `edit`: bells typed into the screen go live with **Berlakukan**, and ring.
- `by-hand`: **Bunyikan bel** rings at once and turns into **Hentikan bel**, which silences it.
- `mute`: **Senyapkan hari ini** silences the bells of today until **Batalkan senyap**.
- `volume-0`: at volume 0, a bell that comes due is silent and is recorded as `muted`. The list says **Senyap**, and **Bunyikan bel** is disabled.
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
- **Leave the time empty.** Click **Tambah bel**, pick today, and press **Enter** in the empty time. The footer asks for the time. Two seconds later, the snapshot still has no bell in `draft` or `live`.
- **Type five bells.** The first is for the minute before now, and the others are for the next four minutes. Click **Berlakukan**. The first one shows only its time and name, in another color than a bell that is coming, and has no ring. The second one says **Berikutnya** and rings in its minute. `watchDenials` looks at every change of the page from the publish until that ring, and finds no **Tidak ada bel** or **Belum ada bel**.
- **Mute.** Click **Senyapkan hari ini** before the third bell, and **Batalkan senyap** 40 seconds into its minute. The meter hears nothing, and the record says `muted`.
- **Turn the volume down.** Drag **Volume** to its lowest end before the fourth bell. The day is not muted any more, so only the volume can silence the bell. The heading is **Volume 0, bel senyap**. The record says `muted`, and the meter hears nothing for the first 40 seconds of the minute.
- **Leave an edit.** Click **Ubah**, remove the fifth bell, close the window, and open it again. **Lanjutkan** and **Buang** are there.
- **Turn the volume up.** Drag **Volume** to its highest end. The fourth bell still says **Senyap**. The fifth bell rings, although the waiting edit removes it, and it is the first sound since the mute.
- **Lose the speaker.** `checkSpeakerGone` looks at the window that a click on a [notification](warnings.md) opened, after the bells without a speaker. The alert names the speaker, and the panel loses its red after the speaker returns.

## Gotchas

- `rowSays` compares the words of a row, so new words for **Berikutnya** or **Senyap** break it. `watchRow` proves only that the row of a bell changed, so new words for another status break no check.
- At volume 0, a bell that is still to come says **Senyap** too. So the check also reads the status from the snapshot, and reads the row again after the volume went up.
- `Snapshot.today` can say `coming` for a bell of a muted day, so the row changes at the mute and the status changes in the minute.
- The five bells must be bells of one day. In the last minutes before midnight, the check waits for the second minute of the new day. That takes up to six minutes.
- Before **Berlakukan**, the left side says **Belum ada bel**, because no bell is live yet. `watchDenials` starts to count when the editor closes.
- `openScreen` makes the page behave as if its window had the focus, because Windows can keep the window of a script in the back.
