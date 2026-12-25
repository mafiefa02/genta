# Genta plan

Genta rings scheduled bells from an ordinary Windows computer, for any place that runs on a timetable. The user sets it up once, and it rings all day from the system tray, with no internet.

## Rules that must never break

1. A bell never rings twice.
2. A bell that did not ring is recorded, and the app shows it.
3. Editing never changes what rings today until the user makes it live.

## Decisions

| Topic     | Decision                                                                        | Why                                                                                                                           |
| --------- | ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Platform  | Windows 10 or later, 64-bit                                                     | Electron has no build for older or 32-bit Windows. macOS is for development only.                                             |
| App       | Electron, Effect 4, and Effect UI. No React.                                    | One language for the whole app. Effect UI is experimental, so its version is pinned and no bell logic lives in the screens.   |
| Old Genta | No upgrade path and no data import                                              | Nobody uses version 1.                                                                                                        |
| Time      | A bell is a local wall-clock time, such as `06:45`, and a day is a local date   | Version 1 stored UTC times with local weekdays, so bells before 07:00 WIB rang a day late.                                    |
| Memory    | Closing the window destroys it. CI reports memory on Windows and sets no limit. | Genta runs beside other programs on old computers, so growth should be seen. A limit would reward workarounds over good code. |
| Graphics  | Hardware acceleration is on, and the tray menu can turn it off                  | A broken driver on an old computer can leave the window blank, and the tray still works then.                                 |
| Language  | The app is in Indonesian                                                        | Genta is made for use in Indonesia.                                                                                           |

## Model

- A **bell** is a time, a name, and a sound.
- The **usual week** gives each weekday a list of bells, or none.
- The **calendar** says which dates differ. A row covers one date or a range, and has a name. Without bells it is a day off, and with bells it has a week of its own, such as the hours of Ramadan. It ends by itself. A day off beats a row with bells, and a row with bells beats the usual week.
- A **later start** replaces the usual week from a date on, for good.

[bell-engine.md](bell-engine.md) says how these decide what rings. There is no repeat every year, no month grid, and no library of saved weeks.

## Phases

1. **Foundation.** Toolchain, an empty app in the tray, a Windows installer, and a memory check in CI.
2. **Bell engine.** Day plans, schedules, the database, and the sound player. Tests simulate whole weeks, and a TLA+ model checks rules 1 and 2. Genta starts with Windows and reconnects to speakers.
3. **Screens.** Today, the day builder, sounds, a speaker test, and manual control: ring now, stop, mute today, and volume.
4. **Calendar.** Holidays, date ranges, and choosing when a schedule goes live.
5. **Later.** App updates, backup to a file, spoken announcements, then phone control.
