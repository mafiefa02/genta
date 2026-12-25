# Screens

The screen of Genta shows what the main process knows, and asks it to do things. All of that goes through one service, `Screen`, in `apps/desktop/src/screen`. This page is the reference for whoever connects the service to a window or draws the screen. [bell-engine.md](bell-engine.md) explains how the engine behind it works.

- [contract.ts](../apps/desktop/src/screen/contract.ts) holds the schemas of everything that crosses to the window. It imports no Node, no Electron, and no database, so the page can import it too.
- [bridge.ts](../apps/desktop/src/screen/bridge.ts) holds `Bridge`, the type of `window.genta`, and the schemas `Update` and `Reply`. The page can import it too.
- [problems.ts](../apps/desktop/src/screen/problems.ts) holds the sentences about what is wrong. The tray and the [notifications](warnings.md) use them too, so change them there.
- [screen.ts](../apps/desktop/src/screen/screen.ts) is the service. `layerEngine` builds it, so the `engine` in `main.ts` already holds it.

## How the window is connected

The page reaches the main process only through `window.genta`. [preload.ts](../apps/desktop/src/screen/preload.ts) puts it there, and it passes plain JSON through without a look.

- `subscribe(listener)` opens a channel of its own to the main process. The main process takes a snapshot at once, and then about once a second. It sends an `Update` when the snapshot differs from the last one that it sent, and after every command, also when nothing changed. A snapshot that fails becomes `Unreadable`.
- `run(command)` decodes a `Command`, a `SoundCommand`, or a `CalendarCommand`, and runs it. It answers a `CalendarCommand` with a `CalendarReply`, and the others with a `Reply`. The promise rejects when the command has a wrong shape, and Genta then does nothing. The answer and the `Update` of a command travel apart, so either can come first.

`Bridge` is the type for a page that knows only `Command`. `SoundBridge` is the same `window.genta` for a page that sends a `SoundCommand` too, and `CalendarBridge` for one that also sends a `CalendarCommand`.

The updates stop when the subscriber stops, when the page goes away, and when the window closes. A sound that somebody hears ends with the window too. A command that has begun still ends after the window closes, so a user can save and close at once.

[windowLink.ts](../apps/desktop/src/screen/windowLink.ts) decides what to send and when, and knows no Electron. [connectWindow.ts](../apps/desktop/src/screen/connectWindow.ts) ties it to the window, and accepts messages only from the main frame. Genta's own page is the only one that this frame can load.

## The service

- `snapshot` gives everything that the screen shows. It is cheap and never writes to the database, so call it about once a second while a window is open. Do not call it without a window. It also makes Genta look for the speaker, and each look opens a hidden window for a moment.
- `run(command)` does one thing. It ends when the next snapshot shows the change, so take a new snapshot after it.
- `sounds` does what a `SoundCommand` asks for. `sounds.add` takes the path of a file, because only a window can open the file window.
- `calendar` does what a `CalendarCommand` asks for.

Every value crosses in its encoded form, which is plain JSON. The page encodes a command with `Command`, and decodes what it receives with `Update`, `Reply`, and `CalendarReply`. The main process decodes every command, because a page is outside data.

`snapshot` fails when the database cannot be read. The engine then has the same trouble, and `BellEngine.health` says since when and why.

## Snapshot

| Field      | Meaning                                                                                                                                                                                                                                                                     |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `minute`   | The local date and minute that Genta rings by. Show this clock, not the clock of the page.                                                                                                                                                                                  |
| `today`    | The bells of today in time order. Each has a `time`, a `name`, a `status`, and a `problem`, and some have an `otherSound`.                                                                                                                                                  |
| `next`     | The next bell that will ring, with its `minute` and `name`. It can be up to 366 days ahead, so it is there behind a long shutdown too. It leaves out muted bells and days off. `null` means that no bell rings in all that time. It ignores a missing speaker and volume 0. |
| `live`     | The usual week that rings. Rows of the [calendar](#calendar) replace it on their dates. It has a list of bells for each weekday, from `monday` to `sunday`. [The sound of a bell](#the-sound-of-a-bell) says what `sound` means in it.                                      |
| `draft`    | The usual week that the user edits. It equals `live` until the first `SaveDraft`.                                                                                                                                                                                           |
| `sounding` | A sound plays now: a scheduled bell, a bell by hand, or a sound that somebody hears. `Stop` ends it.                                                                                                                                                                        |
| `muted`    | Today is muted. It turns `false` at midnight, and when the clock is set to an earlier date.                                                                                                                                                                                 |
| `volume`   | Genta's own volume, a whole number from 0 to 100. The first run starts at 100. At 0, no bell makes a sound, so show a `coming` bell as silent.                                                                                                                              |
| `speaker`  | `present`, `absent`, or `unknown`. `unknown` means that Genta has not looked yet, looked too long ago, or could not look. It usually lasts a second or two after the window opens.                                                                                          |
| `health`   | `Working`, or `Failing` with `since` and `why`. While it is `Failing`, bells may not ring.                                                                                                                                                                                  |
| `calendar` | The dates that do not follow the usual week, what today and tomorrow are, and what a publish would do to today. See [Calendar](#calendar).                                                                                                                                  |
| `sounds`   | The usual sound, the sounds that a person brought in, and what somebody hears now. See [Sounds](#sounds).                                                                                                                                                                   |

`next` can carry the current minute, for the moment between the start of the minute and the sound.

`otherSound` is there only when a bell does not play the live usual sound. It is a file name, or `null` for the bell that ships with Genta. A bell that rang keeps the sound that it had then. So it gets an `otherSound` when another usual sound goes live later.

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

| Command                | What it does                                                                                                                                                                                                                                                                                    |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SaveDraft { week }`   | Saves the whole week as the draft. It changes nothing that rings. The draft survives a closed window and a restart. Every bell needs a time and a name. It keeps the usual sound and the calendar of the draft.                                                                                 |
| `DiscardDraft`         | Sets the draft back to what is live: the week, the usual sound, and the calendar.                                                                                                                                                                                                               |
| `Publish`              | Makes the draft live from the next minute on, its week, its usual sound, and its calendar together. A minute that has begun keeps its old bells. It publishes what is saved, so send `SaveDraft` first.                                                                                         |
| `RingNow`              | Plays the live usual sound, also on a muted day. The bell that ships with Genta stands in for a missing or damaged file. It ends when the sound starts. It does nothing at volume 0, so disable its button there. It also does nothing while another bell has its turn. `today` never shows it. |
| `Stop`                 | Cuts the sound that plays, and ends when it is silent. A second bell of the same minute still rings.                                                                                                                                                                                            |
| `SetMuted { muted }`   | Mutes the rest of today, and cuts a scheduled bell that rings. `false` lets the later bells ring again. The mute ends at midnight.                                                                                                                                                              |
| `SetVolume { volume }` | Sets the volume of every sound that starts from now on. At 0, a bell that comes due is recorded as `muted`. Each call waits for the disk, so send it when the user lets go of the slider, not while it moves.                                                                                   |

A command that fails gives a `CommandFailed` with a `reason`:

- `not-saved`: the disk or the database refused, and nothing changed.
- `no-speaker`, `sound-unplayable`, or `player-failed`: `RingNow` made no sound.

## Calendar

Some dates do not follow the usual week. The user plans them in the calendar, and the calendar is a part of the draft: `SaveCalendar` saves it there, and it counts only after `Publish`. [bell-engine.md](bell-engine.md#what-rings-on-a-date) says which bells a date has.

### What a calendar holds

`calendar.live`, `calendar.draft`, and `SaveCalendar` have the same shape:

| Field   | Meaning                                                                                                                                                        |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rows`  | The special dates, by their first date. A row that is over is not in it.                                                                                       |
| `later` | `{ from, week }`: from this date on, `week` is the usual one. `null` when no change waits for a date. There is one at most, so a new one replaces the old one. |

Each row has these fields:

| Field        | Meaning                                                                                                                                                                                                       |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`         | Any text that no other row has. The page makes it up for a new row, and keeps it when the user edits the row. Genta takes a row with another `id` for another row.                                            |
| `name`       | What the user calls it, such as "Libur Lebaran". It cannot be empty.                                                                                                                                          |
| `from`, `to` | The first and the last date, both included. A single date has the same in both. They are local dates, such as `2027-03-10`.                                                                                   |
| `bells`      | `null` for a day off. Otherwise it is a week, with a list for each weekday, as in `live`. The user starts from a copy of the usual week, and the page makes that copy. A `sound` means the same as in `live`. |

When the date of `later` comes, the later week is the usual week. The snapshot then shows it as `live`, and `calendar.live.later` is `null`. The draft follows the same rule.

### `calendar` in the snapshot

| Field         | Meaning                                                                                                                                                                                          |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `live`        | The calendar that counts.                                                                                                                                                                        |
| `draft`       | The one that the user edits. It equals `live` until something waits.                                                                                                                             |
| `today`       | What today is, under the live calendar.                                                                                                                                                          |
| `tomorrow`    | The same for tomorrow. It says what follows on the last day of a row.                                                                                                                            |
| `ifPublished` | What `Publish` would do to the rest of today.                                                                                                                                                    |
| `ended`       | The row that `UndoEnd` brings back, with its `id`, `name`, `from`, and `to` from before the end. `null` when there is none. It stays until a publish, or until the last date of the row is over. |

`today` and `tomorrow` have one of three tags:

| `_tag`       | Meaning                                                                                                    |
| ------------ | ---------------------------------------------------------------------------------------------------------- |
| `Usual`      | The usual week. The date can still have no bells, such as a Sunday.                                        |
| `DayOff`     | No bell rings. `today` of the snapshot still has the bells that passed before a publish made it a day off. |
| `OtherBells` | The bells of a row ring.                                                                                   |

`DayOff` and `OtherBells` also have `row`, with its `id`, `name`, `from`, and `to`, and `isLastDay`, which is `true` on the last date of the row. When two days off cover a date, `row` is the one that ends last. The day after a last day can be a day off of another row, so read `tomorrow` before you say that bells ring again. For the time of the next bell, read `next`.

When `tomorrow` is `Usual` and `live.later.from` is that date, a new usual week starts then.

### Before the user applies a change

`ifPublished` speaks about the bells of today after the minute on the clock:

| Field        | Meaning                                                                                                                |
| ------------ | ---------------------------------------------------------------------------------------------------------------------- |
| `day`        | What today would be, as in `calendar.today`.                                                                           |
| `lost`       | The bells that would not ring any more, each with its `time` and `name`. For "Bel 12.00 hari ini tidak akan berbunyi." |
| `gained`     | The bells that would ring and now do not. A bell that moves is in both lists.                                          |
| `otherSound` | The bells that would ring with another sound.                                                                          |

All three lists are empty when the change does not touch the bells of today. They say nothing about a mute, volume 0, or a missing speaker.

`ifPublished` is about the draft that is saved. For an edit that is not saved yet, call `changeToday(live, edited, { minute })` from [calendar.ts](../apps/desktop/src/bells/calendar.ts). The page can import that file, and these functions of it help too. A plan for them is `{ week, usualSound, calendar }`:

- `dayOn(plan, date)` gives the `dayOff`, the `otherBells`, and the `week` of any date. On a day off, `week` has the bells that stay silent.
- `overlapOf(rows)` gives the first two rows with bells that share a date, or `null`.

### Calendar commands

| Command                     | What it does                                                                                                                                                                                                                                                                                                         |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SaveCalendar { calendar }` | Saves all rows and the later start in the draft. It replaces what the draft had, so send the rows that stay too. It keeps the week and the usual sound of the draft. It changes nothing that rings. A row whose week has no bells at all becomes a day off.                                                          |
| `EndRow { id }`             | Ends a live row that covers today, from the next minute on and without `Publish`. This is "Akhiri libur sekarang" and "Akhiri sekarang". The row keeps its dates before today. It goes away when it began today. Everything else in the draft keeps waiting. If another day off covers today, today stays a day off. |
| `UndoEnd`                   | Brings back the row in `calendar.ended`, from the next minute on.                                                                                                                                                                                                                                                    |

To change the usual week from a date on, send `SaveCalendar` with the rows of the draft and the new `later`. A `later` whose date is today or earlier counts at once after the publish. While a later start waits, `SaveDraft` changes only the week before it.

The promise of `run` rejects when a row ends before it begins, when a date does not exist, or when two rows have the same `id`. Otherwise the answer is a `CalendarReply`:

| `_tag`        | Meaning                                                                                                                                                                                                                                   |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Done`        | Genta did it.                                                                                                                                                                                                                             |
| `Overlapping` | Two rows with bells share a date, and nothing changed. `rows` has both, each with its `id`, `name`, `from`, and `to`. `SaveCalendar` answers so, and `UndoEnd` when the draft has other bells for those dates by now.                     |
| `Outdated`    | The page was behind, and nothing changed. `EndRow` answers so when no live row with that `id` covers today, such as just after midnight. `UndoEnd` answers so when there is nothing to bring back. The next snapshot shows how it is now. |
| `Failed`      | The disk or the database refused, and nothing changed. Its `reason` is `not-saved`.                                                                                                                                                       |

A row can be one date or several, with bells or without, so the headline of the left side needs only `today`, `tomorrow`, and `next`:

| What the screen says                       | Where it comes from                                       |
| ------------------------------------------ | --------------------------------------------------------- |
| "Hari ini libur", its name, and until when | `today` is `DayOff`, with `row.name` and `row.to`.        |
| "Berbunyi lagi Kamis, 07.15."              | `next`. When it is `null`, no bell rings within a year.   |
| "Jam Ramadan sampai 9 Maret"               | `today` is `OtherBells`, with `row.name` and `row.to`.    |
| "Jam Ramadan, hari terakhir"               | The same, with `isLastDay`. `tomorrow` says what follows. |
| "Kamis libur: Cuti bersama"                | The first of `live.rows` whose `from` is after today.     |
| "Jadwal baru mulai Senin, 1 Februari."     | `live.later.from`.                                        |

## Sounds

There is one usual sound for all bells on all days, and a bell can be an exception. This holds for the bells of rows and of a later start too. The usual sound is a part of the draft: `ChooseUsualSound` saves it there, and it rings only after `Publish`.

### The sound of a bell

In `live`, in `draft`, and in `SaveDraft`, the `sound` of a bell has three meanings:

| `sound`      | Meaning                                                                          |
| ------------ | -------------------------------------------------------------------------------- |
| `null`       | The usual sound. A new bell starts with it.                                      |
| `":shipped"` | The bell that ships with Genta, as an exception. The constant is `SHIPPED_BELL`. |
| A file name  | That sound, as an exception.                                                     |

An exception stays one when it names the same sound as the usual one. It then keeps that sound when the usual sound changes.

Everywhere else, `null` is the bell that ships with Genta: in `usual`, `heard`, `otherSound`, `ChooseUsualSound`, and `HearSound`. `soundOf(bell.sound, usual)` in [schedule.ts](../apps/desktop/src/bells/schedule.ts) turns the first form into the second. The page can import it.

### `sounds` in the snapshot

| Field         | Meaning                                                                                                                                                                 |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `usual.live`  | The usual sound that rings.                                                                                                                                             |
| `usual.draft` | The one that the user chose. A change waits when it differs from `usual.live`, when `draft` differs from `live`, or when `calendar.draft` differs from `calendar.live`. |
| `added`       | The sounds that a person brought in, by name. The bell that ships with Genta is not in it.                                                                              |
| `heard`       | `{ sound }` while `HearSound` plays, and `null` otherwise. It is `null` for `RingNow` and for a scheduled bell, which set only `sounding`.                              |

Each sound of `added` has these fields:

| Field        | Meaning                                                                                                                                                                                                                                          |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `sound`      | The file name, with its type. No two sounds differ only by their type, so the screen can show the name without it.                                                                                                                               |
| `isMissing`  | A bell or the usual sound names it, and its file is gone. The bell that ships with Genta rings in its place. `soundOf` finds the bells that it concerns.                                                                                         |
| `bells.live` | How many bells of the live plan play it, with the usual sound counted in. A bell on five days counts five times. The bells of rows and of a later start count too, but not those of a row that is over. `bells.draft` is the same for the draft. |
| `isUsed`     | The live side or the draft names it, as a sound of a bell or as the usual sound. `RemoveSound` refuses it then. A usual sound is used even when every bell is an exception.                                                                      |

Genta looks at the folder for every snapshot, so a file that goes missing shows within about a second, before its bell is due. It does not look into the files. A damaged file shows only when it should play.

### Sound commands

| Command                      | What it does                                                                                                                                                                                                           |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ChooseUsualSound { sound }` | Saves the usual sound in the draft, beside its bells. Nothing that rings changes before `Publish`.                                                                                                                     |
| `AddSound`                   | Opens the file window of the system, checks the file, and keeps a copy. It uses the sound for nothing. It answers only when the person is done, which can take minutes.                                                |
| `RemoveSound { sound }`      | Deletes Genta's copy. It first ends the sound when somebody hears it.                                                                                                                                                  |
| `HearSound { sound }`        | Plays a sound at Genta's volume, also on a muted day. It ends when the sound starts, and it ends an older sound that is only heard. It does nothing at volume 0, or while a bell has its turn. `today` never shows it. |
| `StopHearing`                | Ends what `HearSound` started, and never a bell. Send it when a list of sounds closes. For a button that a person clicks, `Stop` works too.                                                                            |

Their replies add three cases to `Done` and `Failed`:

- `Added { sound }`: the name that the sound has in Genta. It can differ from the name of the file.
- `Cancelled`: the person closed the file window without a file, or a file window was already open. Show nothing.
- `Refused { why }`: Genta did not take or remove the sound, and nothing changed.

| `why`        | Meaning                                                         |
| ------------ | --------------------------------------------------------------- |
| `unplayable` | The file is damaged, or it is no sound that Genta can play.     |
| `too-large`  | The file has more than 100 MB.                                  |
| `bad-name`   | The name has a character that no file on Windows can have.      |
| `in-use`     | `RemoveSound` found the sound in the draft or on the live side. |

`Failed` has the reasons of the other commands. `HearSound` fails with `sound-unplayable` when the file is missing or damaged, because nothing stands in for a sound that somebody wants to hear. `AddSound` fails with `no-speaker` when no speaker is there, because Genta cannot check a file without one.

### What `AddSound` takes

- **Types.** The file window offers `mp3`, `wav`, `m4a`, `aac`, `ogg`, `opus`, and `flac`. Genta refuses other types. For these, the player decides: it gets the copy ready as it does for a bell, without a sound.
- **Size.** Up to 100 MB. That is about nine minutes of WAV, or more than an hour of MP3.
- **A name that is taken.** The same file again is no new sound, and `Added` gives the name of the first. Another file gets a name such as `Lagu (2).mp3`. A new file never replaces one that is there, because that would change what rings without a `Publish`.
- **A name whose file is missing.** The new file takes that place at once, under the old name. This is how a person repairs a missing sound, so it needs no `Publish`.
- **Upper and lower case.** `Lagu.mp3` and `lagu.MP3` are the same name, as they are for Windows.
