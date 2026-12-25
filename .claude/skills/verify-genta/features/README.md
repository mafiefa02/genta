# Genta verification map

Each file says what a user can do, how to reach it, how the harness drives it, and what proves it. Read [the skill](../SKILL.md) first.

- [Ring bells](ring-bells.md): bells of the live plan, restarts, a missing speaker, and the time zone.
- [Window bridge](window-bridge.md): what the page can reach, its updates, its commands, and the stop after a close.
- [Own sounds](own-sounds.md): sounds that a person brings in, the usual sound, and hearing one.
- [Calendar](calendar.md): days off, an early end, and dates with bells of their own.
- [Use the screen](use-the-screen.md): the first run, edits, a ring by hand, the mute, and a missing speaker, with clicks and keys.
- [Warnings](warnings.md): the notifications and the tray while the window is closed.
- [Start and tray](start-and-tray.md): the window, the tray, the login entry, and the message when no bell can ring.

Every check starts from a new profile that `smoke.ts` makes. The checks build on each other, so their order in `smoke.ts` matters. Report a check that did not run as not run, with the reason.
