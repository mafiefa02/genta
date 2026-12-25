# Own sounds

A person brings in a sound file, makes it the usual sound of all bells, hears it, and removes it. [docs/screens.md](../../../../docs/screens.md#sounds) explains the contract. No screen uses it yet, so the page sends the commands through `window.genta`.

## Sub-features

- `add`: Genta keeps a copy of a file that can play, and refuses a damaged one. Both make no sound.
- `waits`: another usual sound changes nothing that rings before `Publish`.
- `live`: after `Publish`, the next bell plays the new usual sound.
- `hear`: a person hears a sound, hears another in its place, and stops it. It also ends with the window.
- `lost`: the window shows a file that is gone, and the bells that use it, until somebody adds it again.
- `remove`: a sound in use stays. Any other goes, also right after it was heard.

## How to get to it (user POV)

The next screen will have it: **Suara** beside the volume, and a sound beside the name of each bell.

## Driving it with smoke.ts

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
- On macOS nothing measures sound. The run then proves the replies, the snapshots, the record, and that the bell ended sooner than the shipped one could.
- On Windows, only a `wav` and an `mp3` have played. The player loaded one file of each other type once by hand on macOS, on 25 December 2026, with the same version of Electron.
