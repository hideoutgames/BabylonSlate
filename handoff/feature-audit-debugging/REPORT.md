# Audit: debugging

**State: part 1, the console commands, is done and can be reviewed. The debugger, the Output Log and the console window, Stats and the Profiler, and Checks are still to come.**

Branch: `agent/feature-audit-debugging-s15j`, cut from `main` at `5ab9b56261`. It changes nothing that the clean physics and Scenes branches fix.

# Part 1: Console commands

## Fixed

| Commit | What was wrong | What happens now | Its test before |
| --- | --- | --- | --- |
| `546ab1cc87` | `gpuload`, `framesinflight`, `discardsamples`, `gpuprobe` and `gpubusy` act on the Engine that the editor shares with Play, and nothing took them back. After `gpuload 20` and Stop the editor went on drawing that load, in every view, until it was reloaded | The Play view puts each back as it closes | 1 test |
| `ab57379069` | `allocations` and `collections` answered "on" in a Preview Build and in a game with the debugger, but the page counted nothing and the game's own table was thrown away | Both hosts share one counter for the page. The tables reach the log, and `collections nudge` runs there too | 1 test |
| `9cc02d0def` | `gpuload` and `framesinflight` without a value failed, though the page says that a command which sets a value prints it then. `snapshot stop` reported success with no snapshot recording | They print the value. `snapshot stop` says "no snapshot is recording" | 2 tests |
| `8bc36aa550` | `stat memory off` opened a closed Stats in Play, and not in a Preview Build | It stays closed | 2 tests |

Page: `432c721e2e`. Test: `f98806912e`.

For the reviewer: `546ab1cc87` keeps the way back of each command in the Play view, next to the release of the other GPU savings that was there already. The Feature Test Check sends its commands again after it restarts Play, so it does not rely on what stayed.

## Ledger

`f98806912e` runs 108 lines, with every command except `pause`, `step`, `dumplog`, `preservebuffer` and `quit`, from one game in four builds. Those five have tests of their own.

| Claim | Measured |
| --- | --- |
| Play, Preview Build, a game with the debugger | The same answer to all 108 lines |
| An exported game | Runs the 10 core lines as the others do. Refuses all 98 debug lines with "debug command … is not available in this build" |
| Preview Build against export | No difference in any command |
| Every command has an effect | Each one's message reaches the renderer in both hosts through one list. Three did not (`ab57379069`) |
| Values left out | `volume`, `framecap`, `slomo`, `quality` and each group, `antialiasing method`, `waterstyle`, `framephase`, `framepacing`, `gpuload`, `framesinflight` |
| On and off | `on`, `off`, `yes`, `no`, `0`, `1`, and nothing for on. `quality shadows enabled` needs a word |
| Limits | `slomo` 0 to 8, `volume` 0 to 1, `gpuload` 0 to 64, shadow distance from 100, resolution scale, the water settings: what lies outside is refused |
| Names | Capital letters do not matter in a command. An actor's name must match exactly; `possess Hero Ship` says to use quotes |
| From inside a tick | `step` and `pause` stop after the running tick, `gc` collects at its end, `destroyactor` destroys after it, `quit` stops the game at once |
| `reset` | Returns to what the session started with |
| `changescene` | By name and by GUID. A Preview Build and an export know only the Scenes they contain, and Play knows all: the page says so now |

Three things exist only in the editor, and the page says so now: the fly stick of `freecam` (Play), and the windows that `behaviourtreedebug` and `snapshot` fill.

Not measured again, since tests hold them: the console window (suggestions, history, the error and warning filters, copying, clearing), your own commands, the warnings in the editor for a debug command or a reserved name, and the Profiler's three commands.

## Questions for the owner

None from this part.

## Checks of part 1 at `432c721e2e`

| Check | Result |
| --- | --- |
| All tests of the runtime | 276 files, 4,079 passed, 31 skipped |
| Debugger, exporter, the renderer's view, audio and animation, and seven more packages | 390 files, 6,222 passed, 8 skipped |
| Editor (Play, diagnostics, console, Stats and more), Feature Test, docs, player | 227 files, 3,084 passed, 13 skipped |
| Tooling | 315 of 315 |
| Browser: the commands in four builds, the console, breakpoints, the Profiler, Preview Build | 11 of 11 |
| Types of eleven packages, the player and the editor, eslint, public hygiene, import cycles | Clean |

Skills used: writing-tests, babylonjs, wait-efficiently.
