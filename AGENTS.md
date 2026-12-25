# Genta

Genta is an app for Windows that rings bells on a schedule. Read [docs/plan.md](docs/plan.md) for the decisions, the phases, and the rules that must never break.

## Layout

| Path                  | What it is                                              |
| --------------------- | ------------------------------------------------------- |
| `apps/desktop`        | The Electron main process: tray, window, and installer. |
| `apps/ui`             | The screens, in Effect UI.                              |
| `oxlint-plugin-genta` | Lint rules, most of them adapted from T3 Code.          |

## Checks

- Run `pnpm check:changed` before you push. It covers format, lint, types, unused code, and the tests your change reaches.
- While you work, run `pnpm exec vp test run <file>` and `pnpm exec effect-tsgo vp check <file>`. Plain `vp check` and `vp lint` fail, because only `effect-tsgo` loads the Effect lint rules.
- After a change to the bell engine, the sound player, the tray, or the login entry, follow [verify-genta](.claude/skills/verify-genta/SKILL.md) to drive the real app.
- When a mistake has a shape in code, add a rule to `oxlint-plugin-genta` instead of a note here.

## Writing code

- Effect 4 and Effect UI are newer than what you remember. Look every API up in `node_modules/effect/AGENTS.md` of the app you are in, and in the `ai-docs` folder beside it.
- Import Effect and Node modules as namespaces: `import * as Effect from "effect/Effect"`, `import * as NodePath from "node:path"`.
- Parse outside data at the edge with `Schema`, then trust the types.
- Comments say why, never what.
- Vite+, `@effect/tsgo`, and Effect ship in step. Bump them together in `pnpm-workspace.yaml`, in one commit.

## Memory

Genta runs all day on old computers, so prefer the lighter of two equally good designs. CI reports the memory of the installed app on Windows, and there is no limit to pass. Never trade correctness or clear code for a smaller number. When memory grows, say so in the PR and say why.
