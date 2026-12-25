# Window bridge

The page of the main window shows what Genta knows and commands it through `window.genta`. [docs/screens.md](../../../../docs/screens.md) explains the contract.

## Sub-features

- `exposed`: the page has `window.genta` with `run` and `subscribe`, and no Node.
- `updates`: a subscriber gets a snapshot at once, and another when something changes.
- `refused`: a command with a wrong shape rejects and changes nothing.
- `commands`: `SaveDraft` and `Publish` make a bell ring. [Ring bells](ring-bells.md) proves it.
- `quiet`: Genta takes no snapshot before a page subscribes, after it unsubscribes, or after the window closes.

## How to get to it (user POV)

Open the window from the tray or with a second start. The screen subscribes at once.

## Driving it with smoke.ts

Preconditions: the window is open. `checkBridge` and `checkUpdatesStop` in `smokeBridge.ts` do these steps:

- **Load the page without its script.** `reloadWithoutScript` blocks the script of the screen, which would subscribe. Only the preload runs. The last step loads the screen again.
- **Look at the page.** `Object.keys(window.genta)` is `run` and `subscribe`. `require` and `process` are `undefined`.
- **Subscribe.** `subscribePage` keeps the last update in the page, and `lastUpdate` reads it. The minute of the snapshot equals the minute of the clock of the computer.
- **Send wrong commands.** Every promise rejects, and the volume and the mute stay the same.
- **Count snapshots.** `app.snapshotsTaken` asks the hook. The count stands still for four seconds without a subscriber, and grows with one.
- **Close the window while the page is subscribed.** The count stands still for four seconds.
- **Open the window again.** The new screen publishes the bells of the next checks, so a second connection works too.

## Gotchas

- `CountSnapshots` counts the snapshots of `windowLink.ts`, the only caller of `Screen.snapshot`. A new caller needs the same counter.
- The first subscriber makes Genta look for the speaker. The look starts Chromium's audio services, which stay until Genta quits. The screen subscribes as it opens, so the rows of the memory table include them. Only "Started at login" on Windows does not. On macOS a bell is due then, and it starts them too.
- No check sends a message from another page or an inner frame. The window blocks other pages, and an inner frame gets no preload.
