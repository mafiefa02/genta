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

- A **day plan** is a list of bells: a time, a name, and a sound. A bell without a sound of its own plays the usual sound, which is one for all days.
- A **schedule** gives each weekday a day plan, or no bells.
- The **calendar** picks the schedule for each date. A holiday has no bells. A date range, such as Ramadan, replaces the regular schedule and ends by itself.

## Phases

1. **Foundation.** Toolchain, an empty app in the tray, a Windows installer, and a memory check in CI.
2. **Bell engine.** Day plans, schedules, the database, and the sound player. Tests simulate whole weeks, and a TLA+ model checks rules 1 and 2. Genta starts with Windows and reconnects to speakers.
3. **Screens.** Today, the day builder, sounds, a speaker test, and manual control: ring now, stop, mute today, and volume.
4. **Calendar.** Holidays, date ranges, and choosing when a schedule goes live.
5. **Later.** App updates, backup to a file, spoken announcements, then phone control.
