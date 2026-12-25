# Genta

Genta rings scheduled bells from a Windows computer, for any place that runs on a timetable. Set the schedule once, connect the speakers, and it rings from the system tray, with or without internet.

Version 2 is a rewrite and is not ready for use. [docs/plan.md](docs/plan.md) says what comes next.

Download the Windows installer of version 2 from the [releases page](https://github.com/mafiefa02/genta/releases). A release that starts with `v1` or `v0` is an older app.

## Run it

You need [pnpm](https://pnpm.io/installation). It downloads the right version of Node.

```bash
pnpm install
pnpm dev
```

## Commands

| Command                                 | What it does                                          |
| --------------------------------------- | ----------------------------------------------------- |
| `pnpm dev`                              | Opens the app and reloads the screens as you edit     |
| `pnpm check`                            | Checks format, lint, types, and unused code           |
| `pnpm check:changed`                    | Runs `check`, then the tests that your change reaches |
| `pnpm test`                             | Runs every test                                       |
| `pnpm build`                            | Builds the app                                        |
| `pnpm --filter @genta/desktop dist:win` | Builds the Windows installer                          |

## Credits

The toolchain follows [T3 Code](https://github.com/pingdotgg/t3code), and `oxlint-plugin-genta` adapts its lint rules under the MIT license.
