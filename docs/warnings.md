# Warnings without a window

Genta spends its day in the tray with its window closed. When something is wrong then, a Windows notification says it once, and the tray says it for as long as it is true. This page is the reference for when Genta warns and what it says. [plan.md](plan.md) has the rule behind it: a bell that did not ring is recorded, and the app shows it.

## The tray icon

| Icon                       | Meaning                                                                        | Tooltip                                           |
| -------------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------- |
| A white bell on blue       | Genta works.                                                                   | "Genta"                                           |
| A white "!" on red         | Something is wrong. The table below has every case.                            | What is wrong, and what follows from it           |
| A crossed-out bell on gray | No scheduled bell sounds, because the user muted today or set the volume to 0. | "Disenyapkan hari ini", or "Volume 0, bel senyap" |

When something is wrong and the user also wants silence, the icon is red. When today is muted at volume 0, the tooltip names the volume, as the screen does. Silence raises no notification and adds no line to the tray menu. The blue icon comes back within five seconds after the volume goes up, the mute is taken back, or the muted day ends.

The drawings are in [build/tray](../apps/desktop/build/tray), one for each state and size. After you edit one, run `node scripts/buildTrayIcons.ts` in `apps/desktop` and commit the files that it writes. The icon of the window and the installer is the logo, in `build/icon.ico`.

## When Genta warns

| What is wrong                                                      | Notification                                                                       | Tray                                                   |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------- | ------------------------------------------------------ |
| No speaker is found, and the next bell is a minute away or due now | One for each minute with a bell. Genta takes it away when it is not true any more. | Until Genta finds a speaker, or does not know any more |
| A bell was missed or failed                                        | One for each bell. Bells that were lost together, as in a sleep, share one.        | Until a later bell sounds, or the day ends             |
| `health` is `Failing`, or the bells cannot be read                 | One after about half a minute. Genta takes it away when it works again.            | At once, until it works again                          |
| The database did not open at the start                             | None, because a dialog says it.                                                    | Until Genta quits                                      |

Genta does not warn about these:

- **A bell that the user silenced**, by a muted day or volume 0.
- **A bell that was cut.** The screen does not count it as a problem either.
- **A bell that the last run already warned about.** `reachedBefore` in the record tells the two runs apart.

While Genta's window is in front, there is no notification, because the window says the same. The tray still changes.

### Bells that passed while the computer was off

Genta shows one notification for all the bells of today that passed, such as "3 bel tidak berbunyi semestinya, terakhir 09.00." It says nothing about earlier days. A person who starts the computer cannot ring those bells any more, but should know that today's were lost. This matters most after a crash or a power cut, when nobody knew that Genta was off.

## How Genta knows

[watchTroubles.ts](../apps/desktop/src/watchTroubles.ts) looks every five seconds, for as long as the engine runs. It only reads:

- `RingRecord.overview` gives today's rings, the next bell, the mute, and the volume.
- `BellEngine.health` gives the state of the engine.
- `BellEngine.knownSpeaker` gives what the bells learned about the speaker. It never starts a look. The player warms up a minute before a bell, and that window tells Genta in time.

It does not call `Screen.snapshot`, because that opens hidden windows. So with the window closed, Genta does not notice a speaker that comes back until the next bell warms the player.

## Where the words are

[problems.ts](../apps/desktop/src/screen/problems.ts) holds the sentences for the screen, the tray, and the notifications. A notification has the title and the detail of one problem. The tooltip has both in one text, below the name Genta. The first line of the tray menu has the title, and a click on it opens the window. Windows cuts a tooltip after 127 characters, and `problems.test.ts` fails when a sentence is longer.

`show` in [tray.ts](../apps/desktop/src/tray.ts) is the one place where the tray learns how Genta is.

## Notifications of Windows

- They make no sound. The sound of Windows would come out of the speaker that rings the bells.
- Windows writes the name of the Start menu shortcut above them, which is Genta. The first notification lets Electron rewrite that shortcut, so that a click can start Genta later.
- A person can turn them off, and Windows can hide them. Genta does not hear of that, so the tray always says the same.

## Limits

- When Genta quits between the end of a bell's minute and the next look, at most five seconds later, no notification comes. The tray still says it after the start.
- After a restart in the minute before a bell without a speaker, Genta warns about that bell a second time.
- A bell of 23:59 is announced only by a Genta that runs at 00:00. The tray and the screen show only today.
- After a tooltip changes, UI Automation gives the old text and the new text as the name of the icon. The taskbar does the same to an icon that was made without Electron. The tooltip on the screen has only the new text, but a screen reader may say both.
