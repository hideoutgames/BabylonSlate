# Audit: debugging

**State: all parts are done and can be reviewed. Part 1 is the console commands, part 2 everything else. Code head: `6ab70fc435`.**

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

The questions are at the end of part 2.

## Checks of part 1 at `432c721e2e`

| Check | Result |
| --- | --- |
| All tests of the runtime | 276 files, 4,079 passed, 31 skipped |
| Debugger, exporter, the renderer's view, audio and animation, and seven more packages | 390 files, 6,222 passed, 8 skipped |
| Editor (Play, diagnostics, console, Stats and more), Feature Test, docs, player | 227 files, 3,084 passed, 13 skipped |
| Tooling | 315 of 315 |
| Browser: the commands in four builds, the console, breakpoints, the Profiler, Preview Build | 11 of 11 |
| Types of eleven packages, the player and the editor, eslint, public hygiene, import cycles | Clean |

# Part 2: The debugger, Stats, the Profiler and the logs

## Fixed

| Commit | What was wrong | What happens now | Its test before |
| --- | --- | --- | --- |
| `a2997fb919` | A run keeps the breakpoints it finds as it starts. One that waits in a **Delay**, such as a loop from Begin Play, never stopped at a breakpoint set meanwhile, and still stopped at one that was removed. **Debug Instance** had the same fault: the rest of such a run never lit up | It looks again at each node it reaches after a wait. Runs that never wait are as before | 4 of 5 fail |
| `a6e411dee6` | The graph of Stats drew an average of a fifth of a second as if it were a tick. A single slow tick in it was lost, though the page says that a tick over the budget is red. While the game was paused it repeated the last bar | A bar is the slowest tick of its fifth of a second, in Play and in the player alike, and a pause adds none | 2 tests |

`6ab70fc435` corrects a test that lists the fields each script call writes. It is one fewer now, since the debug trace is read only when asked for.

Pages: `f39f44eba6` (what **Meshes** and **Textures** count), and within `a6e411dee6` the graph and **JS Heap**, which was missing.

For the reviewer: the first one changes what the compiler writes into graphs that wait, in the editor's Play and Simulate only. A Preview Build and an export have no such code. The cost is one look-up per node of a graph that waits, and it ends at a null check when nothing is watched and no breakpoint is set.

## Ledger

| Claim | Measured or held by |
| --- | --- |
| Breakpoints set, added, removed and moved | Measured across two Delays (the fault above). Tests hold conditions, hit counts, trees and State Machines |
| A breakpoint while another is open | Tests: the game stops once for the breakpoints of a tick, and after Resume at the next one |
| What stops a game | Measured: a breakpoint, a **Log** with Error, a failed **Assert**. A Log or a Warning does not. The tick runs to its end first |
| The game's state while stopped | Measured over 20 frames: no tick runs, game time and a Delay stand still, and the Delay ends after Resume as it should |
| Into a function, across graphs, step back and forward | Tests: every node in run order, with its values, over the last 8 ticks |
| Watches and pin values | Tests, in the browser too |
| **Stats: Script** | Measured: objects that take 4, 1 and 1 ms a tick read 6.01 ms, 6.00 of them under **Actors** |
| **Stats: Frames, Steps, budget** | Measured: 60 and 60 a second, 15.67 ms |
| **Stats: Draws and Passes** | Measured: the passes add up to the draw calls, with 1 and with 11 objects |
| **Stats: Memory** | Measured: no texture is 0 B, one box is 912 B of geometry |
| **Stats: Meshes, Textures** | They count all that exists, also levels of detail and the engine's own: 9 and 21 for one box. The page says so now |
| Play and the player | A test holds that both show the same lines for the same numbers |
| **Profiler: Scripts** | Measured over 95 ticks: 4.02 ms a tick for the Class that takes 4, and 2.01 for the one with two actors of 1 ms each. Calls 95 and 190, shares 66.7% and 33.3% |
| Recording costs nothing while off | By reading: scripts are timed only while a recording runs, and no graph has code for it |
| Output Log | Tests: 500 lines, severity, following the newest line, Clear. It lists a repeated line each time. The links to a node are in the **Preview Session Report**, which counts repeats on one entry |
| Runaway loops, traces | Tests hold them |

While a recording runs, the game draws every frame, also those that would repeat the last picture. So a game at rest can show a lower frame rate in a recording than in Stats. On the software GPU here it was 17 against 60.

**Not measured again:** the Feature Test Check and its reports. It is a tool for contributors, no page of ours describes it, and its own tests are large. Say so if you want it audited against `.agents/reference/feature-test.md`.

There is no triangle count in Stats, and no page promises one.

## Questions for the owner

1. **Should breakpoints work in Code assets too?** They exist for graph nodes, Behaviour Trees and State Machines. In a Code asset only an error stops the game, at its line.
   - *Recommended:* yes, as its own task: a click beside the line number. Code is where a stop helps most, since it has no lit path to look at.
   - Leave it: the browser's own developer tools can stop there.
2. **Should Haptic step over, into and out of a function?** A stop comes at the end of the tick, and **Step Forward** and **Step Back** then walk through what ran, functions included. Nothing skips a function or leaves one.
   - *Recommended:* **Step Over** and **Step Out** in that walk, which is a small change, since everything is recorded already.
   - Leave it.

## Checks of part 2 at `6ab70fc435`

| Check | Result |
| --- | --- |
| All tests of the runtime | 276 files, 4,084 passed, 31 skipped |
| Debugger, exporter, the renderer's view, audio and animation, and seven more packages | 390 files, 6,222 passed, 8 skipped |
| Editor (Play, diagnostics, console, Stats and more), Feature Test, docs, player | 227 files, 3,085 passed, 13 skipped |
| Tooling | 315 of 315 |
| Browser: the commands in four builds, the console, breakpoints, graphs and trees in a Simulation, the Profiler | 14 of 14 |
| Types of eleven packages, the player and the editor, eslint, public hygiene, import cycles | Clean |

They ran at `f39f44eba6`, where the one test failed that `6ab70fc435` corrects. That file ran again after it.

Skills used: writing-tests, babylonjs, wait-efficiently.
