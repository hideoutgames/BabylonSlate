# Audit: debugging

**State: reviewed. Everything is on the clean branch `agent/debugging-audit-clean-s15q`: see "After the second review" at the end for the newest state.**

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

# After the review

Branch to take: `agent/debugging-audit-clean-s15q`, head `6cfd44b027`, cut from `main` at `0434b61e37`. It has the ten commits of the audit and the eight below, nothing under `handoff/`, and can be merged whole. `0be9a5a675` and `54af210b33` are the two that belong together.

| Point | Commit | Result |
| --- | --- | --- |
| 1 | `e791f3e439` | The page's memory counters are in a file of their own, `player-debug-memory.js`. Packaging leaves it out of a plain export, and a game without the debugger never looks for it or checks a command for it. The browser test reads every script file of both exports: with the debugger only that file holds the counters, without it none does |
| 2 | `aa468886b5` | The GPU probes give back what they hold first, then the frame limit returns to its default. Tested for `framesinflight off` before, during and between bursts. The first of the three failed before |
| 3 | `69e6463d03`, `335e16017b` | See below. **It found a new fault** |
| 4 | `539b91f447`, `1d1b959ce2` | The reference and the comments are right again. A graph's breakpoints are one object for the whole session now, so a change also reaches a node that waits for its value. The second commit tests breakpoints on Sequence outputs that wait together: set from the start, set while both wait, removed from one, moved to the other |
| 5 | `7c99abd9b7` | Play takes a sample as the game's message arrives, one for each that brings new ticks, by the same function as the player. The timer is gone |
| 6 | `6cfd44b027` | The pages say that a Simulation records no trace. The game and the Profiler both refuse it there, so I corrected the pages |

**The new fault, `335e16017b`.** `wireframe` and `showbounds` answered "on" and drew nothing for most objects. They left out instances, which most placed meshes are, and meshes without a Material of their own. A box placed in a new Scene is both. Neither the old browser test nor my ledger saw it, because both compared only the answers. You were right to ask for effects.

**The browser test now:**
- It takes every command from the engine's own list. A new command that takes a value fails the test until it has a line, or is named as left out. Left out today: `quit`, which ends the test instead, and `dumplog`, whose text is each build's own log.
- `quality`, its seven groups and `help` are in. Each group is set to Low first, since every device starts with other values.
- It checks what happens, in Play, a Preview Build, an export with the debugger and a plain one: the four parts of Stats, the lists of lights, sounds and occlusion, the picture with `wireframe`, `showbounds`, `showcollision` and `worlddebug` on and off again, `slomo`, `destroyactor`, `collections nudge` in the log, `changescene` and `quit`.
- It runs for 37 seconds, where it took 11.

## What the ledger covers of the two pages

Every name in bold in `docs/debugging` exists in the editor: 301 names, of which 7 are examples or are put together from parts.

| Part | Held by |
| --- | --- |
| Profiler: Summary, All Measurements, comparing, history, opening and exporting | Tests of the window, the store and the recorder |
| Profiler: Timeline, its tracks, ranges, markers, over budget, memory | Tests of the window |
| Profiler: Scripts | Measured, and tests |
| Profiler: frame capture | A browser test. That its stages are complete and in order is not checked |
| Traces: recording, budget, ticks dropped, kept traces, the three windows | Tests of the recorder, the editor and the list |
| Debugging: Esc, breakpoints, Debug Instance, Watches, stepping, stopping in Play, the Session Report | Tests, many in the browser |
| Debugging: the toolbar, the Debug menu, Simulate, both Inspectors, Print, Draw Debug | See "After the second review" |
| Debugging: Stats in the iOS, Android and desktop apps | **Not covered:** it needs the apps |
| Profiler: GPU Timing, Long Tasks | **Not covered:** the software GPU here has no timers |

## The two questions, corrected

1. **Breakpoints in Code:** a stop would come at the end of the tick, when the local values of the line are gone. So it shows where and who, but not the locals. Medium to large work. I still recommend it, but less urgently than I wrote.
2. **Step Over and Step Out:** I wrote that everything is recorded already. That was wrong: a step does not say how deep in calls it is. Small to medium work. I still recommend it.

## Checks at `6cfd44b027`

| Check | Result |
| --- | --- |
| All tests of the runtime | 283 files, 4,197 passed, 31 skipped |
| Debugger, exporter, physics, much of the renderer, and seven more packages | 411 files, 6,543 passed, 8 skipped |
| Editor (Play, diagnostics, console, Stats and more), Feature Test, docs, player | 228 files, 3,142 passed, 13 skipped |
| Tooling | 316 of 316 |
| Browser: the commands in four builds, the console, breakpoints, graphs and trees in a Simulation, the Profiler, Preview Build, an exported game | 21 of 21 |
| Types of eleven packages, the player and the editor, eslint, public hygiene, import cycles | Clean |

Skills used: writing-tests, babylonjs, wait-efficiently.

# After the second review

Branch to take: `agent/debugging-audit-clean-s15q`, head `69816986cb`. It has four commits more than `6cfd44b027`.

| Point | Commit | Result |
| --- | --- | --- |
| 1 | `2928f83477` | The game says which step it waits for. The test then holds the key until what the step does is seen, and presses the next one only after the game has seen the release. No press has a length any more |
| 2 | `89f372ca97` | The first picture waits until the view loads no Scene and has presented four frames in a row without holding one. Every build reports both |
| 3 | `1ec71919dd` | The counters' file is asked for by the game's build, like its other files. The test failed first |
| 4 | `69816986cb` | The reference says that the player's page counts too, and where that code is |
| 5 | none | The parts that were missing are below. I found no fault in them |

**Five runs in a row** of `e2e/console-commands-hosts.spec.ts`: 5 of 5 passed, 34 to 37 seconds each.

## The parts that were missing

"Measured" means once, by a test that I did not keep.

| Part | Held by |
| --- | --- |
| The Debug menu: items and defaults | Measured: **Play**, **Preview Build**, **Simulate**; **Start in Open Scene** on, **Start Paused** off; **Profiler…**, **Recent Traces** |
| **Start in Open Scene** off | A browser test, for a Preview Build. **Not covered** for Play |
| **Start Paused** | A test of the session. **Not covered** from the menu |
| **Run Git Benchmark…** | A test that the menu opens its dialog. The benchmark itself is **not covered** |
| The Play toolbar, hiding it, Esc, double tap | Browser tests, one on an iPad's layout too |
| The debug tools' height | **Not covered.** I saw only that the panel opens at half height |
| Simulate: Pause, Stop, Game and Edit, Tab, Return to Scene, Next Frame, Step Back and Forward | Tests, 11 of them in the browser |
| **Keep Simulation Changes** | Tests of the setting, of Undo and of the stored values. That the dialog lets you retry is **not covered** |
| The Simulation Inspector: edits, **Applied**, lists, search, pages | Tests, one in the browser |
| The Simulation Inspector: **Pending…**, **Restart Required**, why an edit failed | **Not covered** |
| The Play Inspector: values follow the game, and are read-only | Measured: the position and the tick in the title go on, stand still while paused, and go on by one tick with **Step One Tick** |
| The Play Inspector: **Use Camera**, **Destroy Actor** | A browser test |
| **Print**, **Print String** | Measured in Play, a Preview Build and both packages: a **Key** replaces its line, the newest is first, a color without alpha is solid, a **Duration** of 0 goes at once |
| **Draw Debug Box** and **Sphere** | Measured in the same four: each shows for its **Duration**. The other ten shapes: **not covered** by me, apart from a test of Line |
| **Node State** of both | Measured: **Development Only** is left out of a plain package alone, **Enabled** stays everywhere, **Disabled** runs nowhere |

## Checks at `69816986cb`

| Check | Result |
| --- | --- |
| All tests of the runtime | 283 files, 4,197 passed, 31 skipped |
| Debugger, exporter, physics, much of the renderer, and seven more packages | 411 files, 6,543 passed, 8 skipped |
| Editor (Play, diagnostics, console, Stats and more), Feature Test, docs, player | 229 files, 3,143 passed, 13 skipped |
| Tooling | 316 of 316 |
| Browser: those of the last round, with four files on Simulate and the Play toolbar | 38 passed, none failed, 1 did not run: the 20 Simulations in a row |
| Types of eleven packages, the player and the editor, eslint, public hygiene, import cycles | Clean |

Skills used: writing-tests, wait-efficiently.
