# Own sounds

A person brings in a sound file, makes it the usual sound of all bells, hears it, and removes it. [docs/screens.md](../../../../docs/screens.md#sounds) explains the contract. Two scripts check it: `smokeOwnSounds.ts` sends the commands through `window.genta`, and `smokeSoundScreen.ts` uses the real screen.

## Sub-features

- `add`: Genta keeps a copy of a file that can play, and refuses a damaged one. Both make no sound.
- `waits`: another usual sound changes nothing that rings before `Publish`.
- `live`: after `Publish`, the next bell plays the new usual sound.
- `hear`: a person hears a sound, hears another in its place, and stops it. It also ends with the window.
- `lost`: the window shows a file that is gone, and the bells that use it, until somebody adds it again.
- `remove`: a sound in use stays. Any other goes, also right after it was heard.
- `exception`: a bell with a sound of its own plays it, and the bells beside it do not.
- `undated`: bells without a weekday survive a closed window. The page keeps them itself, because a draft has no place for them.

## How to get to it (user POV)

- **Suara** above the volume shows the usual sound, and opens the list of sounds. It is not on the first run, before there is a bell.
- In the editor, the note in the name field of a bell opens the same list for that bell. **Suara biasa (Bel bawaan)** takes its own sound away.
- In the list, the triangle plays a sound, the cross removes one that nothing uses, and **Tambah suara…** opens the file window.

## Driving the screen with smoke.ts

Preconditions: an open window, no live bells, and the shipped bell as the usual sound. `checkSoundScreen` in `smokeSoundScreen.ts` leaves the same behind. The hook brings in a tone of three seconds as **Lagu istirahat**.

- **Hear.** Open the list on the left side. Nothing sounds by itself. **Dengarkan Bel bawaan** plays, and **Hentikan Bel bawaan** in the list silences it. In the list of a bell, play the tone and click **Hentikan suara** on the left side. The meter hears nothing for two seconds, so the click did not ring a bell either.
- **Give one bell its own sound.** Type two bells for one minute and a third for the next. Click the note of the first bell, and then **Lagu istirahat**.
- **Let a usual sound wait.** Choose the tone under **Suara**. The bar says **Belum berlaku: suara “Lagu istirahat”.**, and the left side says **Belum berlaku.** above the choice. The two bells then sound for about eleven seconds: the tone, and then the shipped bell. Two tones would last six seconds, and two shipped bells seventeen.
- **Apply it.** Click **Berlakukan**. The third bell sounds for about three seconds.
- **Lose the file.** The left side says that the sound is gone, until the hook adds it again.
- **Remove.** The list has no cross for a sound in use. After **Hapus semua** and **Berlakukan**, it has one, and the click removes the sound.
- **Leave a bell without a weekday.** Type a bell, pick no day, close the window, and open it again. The bar says **Belum berlaku: 1 bel belum punya hari.** and has no **Berlakukan**. **Lanjutkan** shows the bell, and **Batal** drops it.

## Driving `window.genta` with smoke.ts

Preconditions: an open window, and no bell in the next minutes. `checkOwnSounds` in `smokeOwnSounds.ts` does these steps:

- **Bring in.** The script writes a tone of three seconds, and sends its path with the hook command `AddSound`. The hook answers `Added` with the name, and `SoundRefused` for a damaged file. The script then deletes the original.
- **Choose.** `ChooseUsualSound` changes only `sounds.usual.draft`. `RingNow` still plays the bell that ships with Genta: after four seconds there is still sound, and the tone would be over.
- **Publish.** The next bell sounds for about three seconds on the meter, and the bell that ships with Genta lasts more than eight. The record says `rang` without a problem, so nothing stood in.
- **Hear.** `HearSound` starts the tone, a second one starts the shipped bell, and `Stop` silences it.
- **Lose the file.** The script deletes the copy. The snapshot says `isMissing` and counts seven bells, one for each day.
- **Close the window** while a sound is heard. No renderer is left, and the meter stays silent.
- **Remove.** Genta deletes the sound while it is heard. Windows can hold the file for a moment, and Genta tries again until it lets go.

## Gotchas

- **The file window itself is unproven.** No script can drive it on Windows, so the hook hands over the path instead. After a change to `askForSound` in `connectWindow.ts`, click through it on a Windows computer: pick a file, and cancel once.
- **The replies of the file window are only tested.** The tests in `apps/ui` cover each sentence after a refused file, because the hook answers the script and not the screen.
- The list on the left side covers the button **Hentikan suara** in part. So the script clicks that button from the list of a bell, where nothing covers it.
- On macOS nothing measures sound. The run then proves the replies, the snapshots, the record, and that the bell ended sooner than the shipped one could.
- On Windows, only a `wav` and an `mp3` have played. The player loaded one file of each other type once by hand on macOS, on 25 December 2026, with the same version of Electron.
