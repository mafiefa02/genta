# Screens

The screen of Genta shows what the main process knows, and asks it to do things. All of that goes through one service, `Screen`, in `apps/desktop/src/screen`. This page is the reference for whoever connects the service to a window or draws the screen. [bell-engine.md](bell-engine.md) explains how the engine behind it works.

- [contract.ts](../apps/desktop/src/screen/contract.ts) holds the schemas of everything that crosses to the window. It imports no Node, no Electron, and no database, so the page can import it too.
- [bridge.ts](../apps/desktop/src/screen/bridge.ts) holds `Bridge`, the type of `window.genta`, and the schemas `Update` and `Reply`. The page can import it too.
- [problems.ts](../apps/desktop/src/screen/problems.ts) holds the sentences about what is wrong. The tray and the [notifications](warnings.md) use them too, so change them there.
- [screen.ts](../apps/desktop/src/screen/screen.ts) is the service. `layerEngine` builds it, so the `engine` in `main.ts` already holds it.

## How the window is connected

The page reaches the main process only through `window.genta`. [preload.ts](../apps/desktop/src/screen/preload.ts) puts it there, and it passes plain JSON through without a look.

- `subscribe(listener)` opens a channel of its own to the main process. The main process takes a snapshot at once, and then about once a second. It sends an `Update` when the snapshot differs from the last one that it sent, and after every command, also when nothing changed. A snapshot that fails becomes `Unreadable`.
- `run(command)` decodes the command, runs it, and answers with a `Reply`. The promise rejects when the command has a wrong shape, and Genta then does nothing. The `Reply` and the `Update` of a command travel apart, so either can come first.

The updates stop when the subscriber stops, when the page goes away, and when the window closes. A command that has begun still ends after the window closes, so a user can save and close at once.

[windowLink.ts](../apps/desktop/src/screen/windowLink.ts) decides what to send and when, and knows no Electron. [connectWindow.ts](../apps/desktop/src/screen/connectWindow.ts) ties it to the window, and accepts messages only from the main frame. Genta's own page is the only one that this frame can load.

## The service

- `snapshot` gives everything that the screen shows. It is cheap and never writes to the database, so call it about once a second while a window is open. Do not call it without a window. It also makes Genta look for the speaker, and each look opens a hidden window for a moment.
- `run(command)` does one thing. It ends when the next snapshot shows the change, so take a new snapshot after it.

Every value crosses in its encoded form, which is plain JSON. The page encodes a command with `Command`, and decodes what it receives with `Update` and `Reply`. The main process decodes every command, because a page is outside data.

`snapshot` fails when the database cannot be read. The engine then has the same trouble, and `BellEngine.health` says since when and why.

## Snapshot

| Field      | Meaning                                                                                                                                                                                                  |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `minute`   | The local date and minute that Genta rings by. Show this clock, not the clock of the page.                                                                                                               |
| `today`    | The bells of today in time order. Each has a `time`, a `name`, a `status`, and a `problem`.                                                                                                              |
| `next`     | The next bell that will ring, with its `minute` and `name`. It can be up to seven days ahead, and it leaves out muted bells. `null` means that there is none. It ignores a missing speaker and volume 0. |
| `live`     | The week that rings. It has a list of bells for each weekday, from `monday` to `sunday`.                                                                                                                 |
| `draft`    | The week that the user edits. It equals `live` until the first `SaveDraft`.                                                                                                                              |
| `sounding` | A sound plays now, from a scheduled bell or by hand. `Stop` ends it.                                                                                                                                     |
| `muted`    | Today is muted. It turns `false` at midnight, and when the clock is set to an earlier date.                                                                                                              |
| `volume`   | Genta's own volume, a whole number from 0 to 100. The first run starts at 100. At 0, no bell makes a sound, so show a `coming` bell as silent.                                                           |
| `speaker`  | `present`, `absent`, or `unknown`. `unknown` means that Genta has not looked yet, looked too long ago, or could not look. It usually lasts a second or two after the window opens.                       |
| `health`   | `Working`, or `Failing` with `since` and `why`. While it is `Failing`, bells may not ring.                                                                                                               |

`next` can carry the current minute, for the moment between the start of the minute and the sound.

### The status of a bell

| Status        | Meaning                                                                                                                                                    |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `coming`      | It has not rung, and its minute has not passed. On a muted day or at volume 0 it will not ring, so read `muted` and `volume` too.                          |
| `ringing`     | Its sound plays now.                                                                                                                                       |
| `rang`        | Its sound played to the end.                                                                                                                               |
| `interrupted` | Its sound was cut by `Stop`, by a mute, by the next bell, or by the end of Genta.                                                                          |
| `failed`      | Its sound broke off, or never started, after Genta had claimed the bell. Genta does not try again.                                                         |
| `missed`      | Its minute passed without a sound. `problem` says why. `null` means that Genta or the computer did not run, or that Genta did not get to the bell in time. |
| `muted`       | Its minute came while the day was muted, or its turn came at volume 0. It never rings later.                                                               |

`problem` is `no-speaker`, `sound-unplayable`, `player-failed`, or `null`. A `coming` bell has a problem while Genta tries again within the minute. A bell that `rang` with `sound-unplayable` rang with the bell that ships with Genta, because its own sound is missing or damaged.

## Commands

| Command                | What it does                                                                                                                                                                                                                      |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SaveDraft { week }`   | Saves the whole week as the draft. It changes nothing that rings. The draft survives a closed window and a restart. Every bell needs a time and a name. `sound: null` is the bell that ships with Genta.                          |
| `DiscardDraft`         | Sets the draft back to the live week.                                                                                                                                                                                             |
| `Publish`              | Makes the draft live from the next minute on. A minute that has begun keeps its old bells. It publishes what is saved, so send `SaveDraft` first.                                                                                 |
| `RingNow`              | Plays the bell that ships with Genta, also on a muted day. It ends when the sound starts. It does nothing at volume 0, so disable its button there. It also does nothing while another bell has its turn. `today` never shows it. |
| `Stop`                 | Cuts the sound that plays, and ends when it is silent. A second bell of the same minute still rings.                                                                                                                              |
| `SetMuted { muted }`   | Mutes the rest of today, and cuts a scheduled bell that rings. `false` lets the later bells ring again. The mute ends at midnight.                                                                                                |
| `SetVolume { volume }` | Sets the volume of every sound that starts from now on. At 0, a bell that comes due is recorded as `muted`. Each call waits for the disk, so send it when the user lets go of the slider, not while it moves.                     |

A command that fails gives a `CommandFailed` with a `reason`:

- `not-saved`: the database refused, and nothing changed.
- `no-speaker`, `sound-unplayable`, or `player-failed`: `RingNow` made no sound.
