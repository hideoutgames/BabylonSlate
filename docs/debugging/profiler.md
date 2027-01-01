---
asset: Trace
---

# Profiler

Record what frames, ticks and scripts cost, capture the render stages of one frame, and record a trace of the game to replay tick by tick.

## Open the Profiler

1. Press **Play**, or run a [Preview Build](../publishing/preview-build.md).
2. Tap **Debug Tools** in the toolbar over the game.
3. Choose the **Profiler** tab.

Opening it does not record anything, and the game keeps running. It fills the screen, or covers the lower half beside the game ([The debug tools](index.md#the-debug-tools)). Results stay when the game stops: **Debug > Profiler…** opens them again without playing.

Its views stand in the top line, and one button there records what the open view shows. Until the first recording or capture, that button stands in the middle of the view instead:

| View | Its button records |
| --- | --- |
| **Summary**, **Timeline**, **Scripts** | **Record**: a [performance recording](#record-performance). |
| **Frame** | **Capture**: [one frame's render stages](#capture-a-frame). |
| **Traces** | **Record**: a [trace](#trace-recording) of the whole game state. |

## Record performance

1. Tap **Record**.
2. Play the part of the game you want to measure.
3. Tap the red button in the toolbar over the game, which shows how long the recording has run, or wait: recording stops on its own after the **Recording Duration**, when its data budget is full, or when the session ends.

When the Profiler fills the screen, it closes while the game is recorded and opens again with the **Summary**. Over half the screen it stays open beside the game, with **Stop** in its top line; you can also close it without ending the recording.

You can also record by typing `profile start` and `profile stop` in the [console](console.md); `capture frame` captures a frame. **Execute Console Command** cannot run these.

A **tick** here is one game frame in the worker: the game logic once (Event Tick, input, timers and the other per-frame work) plus the physics steps that frame ran. Ticks per second follow the frame rate, so at 120 frames a second there are twice as many ticks as at 60, and script time per second grows with them. Physics keeps its **Physics Rate** in steps per second, so a tick's **Physics** time covers none, one or several steps (Event Physics Tick, the solver and contact events) and its average per second does not change with the frame rate.

### Summary

**Summary** leads with the figures that matter most:

| Figure | Shows |
| --- | --- |
| **Frame Rate** | The rate at the median frame time: half of the frames came at least this fast. |
| **1% Low** | The rate of the slowest hundredth of the frames. It shows the stutter an even frame rate hides. |
| **Slow Frames** | How many frames took longer than the time between the game's frames when you recorded, by more than frames that keep their pace vary: over a quarter of that time or 3 ms, whichever is less. |
| **Script and Physics** | What they took in the median tick, beside what one frame leaves for them ([Frame budget](index.md#frame-budget)). |
| **GPU** | The median GPU time, when **GPU Timing** was on and the browser can measure it. |

**Frame Time** charts every frame; tap one to open it in the **Timeline**. **Where the Time Goes** splits an average tick and an average frame into their parts, and says what holds the frame rate back when something does.

**All Measurements** lists every measurement with its median, p95, p99 and slowest sample: 95% of the samples took the p95 time or less, and 99% the p99 time. It includes each phase of the tick: **Game Instance**, **Scene Subsystems**, **Actors**, **Components**, **Objects** (objects with the Tickable Object interface), **Physics**, **Post-Physics**, **Scene Systems** (Delays, Behaviour Trees, Animation Graphs and crowds) and **Garbage Collection** (collecting created objects). **About This Recording** lists what it was recorded with.

### Keep and compare results

A recording, an exported one or a trace keeps the frame rate the game ran at, so it is judged by its own budget wherever you open it, even on a display with another refresh rate.

Only one recording, frame capture or trace runs at a time. The Profiler keeps your last five recordings and last five frame captures until you close the editor, so capturing a frame does not replace a recording. Very large recordings are kept fewer at a time. When it holds more than one, a list in the top line picks which to show.

The **Profiler Actions** menu (three dots) has the rest:

- **Compare With** compares the recording you see with an older one. The figures then show the change, and **All Measurements** the older value, the newer value and the change; a slower value is red. The comparison stays while you record again, so you can record, change something, record, and compare.
- **Open Saved Result…** loads an exported recording or frame report. It joins the list under its file name, so you can compare with one you exported earlier.
- **Copy as JSON** and **Export as JSON…** take the result you see out of the editor (see [Saving exported files](../projects/index.md#saving-exported-files)).

### Timeline

- The chart has a row for **Frames**, one for **Ticks**, one for **GPU** when GPU timing was on, and one for **Memory**, each with its own scale. **Memory** is the textures and geometry the engine has loaded, in MiB, sampled five times a second. Each tick sits under the frame that showed it. **Ticks** stack each tick's phases. A dashed line marks the budget: for **Frames**, the longest a frame may take without counting as slow; for **Ticks**, the time between the game's frames less 1 ms.
- **Markers** shows loading screens, scene changes and **Long Tasks**: stretches of 50 ms or more when the browser's main thread was busy, which can stall input and frames. Safari does not report long tasks.
- **Metric** picks what **Frames** shows: **Frame Time**, **Preparation**, **Submission** or **Draw Calls**. **Script** or **Physics** shows that part of each tick instead of its phases.
- Hover a bar to read its sample. Tap or click it to select it: the table switches to its frames or ticks, and the details show the sample with the tick its frame presents, or the first frame that presented the tick. The arrow keys move to the previous or next sample.
- Drag across the chart to select a time range. A line then shows each row's count, median, p95 and slowest sample in that range, and how many samples went over budget. **Clear Range** or <kbd>Esc</kbd> removes it.
- **Frames**, **Ticks**, **GPU** and **Memory** above the chart choose the table under it. **Memory** lists textures and geometry apart. **Previous Over Budget** and **Next Over Budget** jump between slow samples, and the **Sample** field selects one by number. The chosen sample's details stand beside the table, or under it on a narrow screen.

### Scripts

**Scripts** lists every Class whose scripts ran while recording, slowest first, and under each one its events, functions and transition rules:

| Column | Shows |
| --- | --- |
| Calls | How many times it ran, counting every object of the Class. |
| Total | Its time over the whole recording, in milliseconds. |
| Per Tick | **Total** divided by the recorded ticks: its average share of a tick. |
| Worst Tick | The most time it took in a single tick. |
| Share | Its part of all the time scripts ran while recording. |

The rows of an [Animation Graph](../assets/animation-graph.md) name its states: **Transition Rule (Idle to Run)** is the rule that takes it from Idle to Run, and **Pose Data (Idle)** the values wired into the pose nodes of Idle.

Each row counts its own time. When **Event Tick** calls a function, the function's time is on the function's row and not on **Event Tick**'s, so a Class's rows add up to the Class. A latent event or function is timed until its first wait, such as a **Delay**. Very short calls are measured with the browser's clock, whose steps can be longer than the call, so trust totals over many calls more than one call's time.

Search filters by Class, event or function name. Tap an event or function to open its graph at its first node, including after Play has stopped; while the game runs, the graph waits in the editor behind it. A recording made in a [Preview Build](../publishing/preview-build.md) measures scripts too. Nothing is measured while you aren't recording.

## Capture a frame

Open the **Frame** view and tap **Capture**. Haptic waits for the next complete frame and lists every render stage in the order it ran, with a bar for when it ran and how long it took. Select a stage for its passes and render targets; select it again for the frame's own details. A paused game can be captured too.

Stage timings include nested passes and waits for the graphics driver. They are not GPU timings for each pass.

## Profiler settings

**Engine Settings > Debugger > Profiler**:

| Setting | Description |
| --- | --- |
| Recording Duration (Seconds) | How long a recording runs, from 1 to 60. Default 10. |
| GPU Timing | Also measures GPU frame time where the browser supports it. Off by default. |
| Profile Retained Data Budget (MiB) | The most timing data a recording keeps, from 4 to 64. Default 16. |

Changes apply to the next recording.

## Trace recording

A trace records the whole game state on every tick, with its logs, prints and input, so you can step through what happened.

1. During Play or a Preview Build, open the Profiler's **Traces** view and tap **Record**. You can also type `snapshot start` in the [console](console.md). A Simulation records no trace.
2. Play through the problem.
3. Tap the red button in the toolbar over the game, type `snapshot stop`, or stop the game.

Each trace is kept as it ends, so you can record several while you play. **Traces** lists all the traces the project keeps, newest first, with when each was recorded, how long it runs, its ticks and its size; tap one to open it in the editor. When the game stops, the last trace you recorded opens by itself. **Debug > Recent Traces** opens any of them later.

A trace is a read-only document with three windows:

- **Timeline** charts script and physics time per tick. The line above the chart shows what the chosen tick took and its budget, and how many ticks were **Slow**, with buttons to jump between those, to zoom and to see the whole trace. Each bar is the slowest tick of those it covers; hover one to read it, and tap it to choose its tick. The marks under the bars show the ticks that recorded logs, prints or input. Step or scrub under the chart, or type a tick's number.
- **Snapshot** shows the game at the chosen tick. **Tree** lists the Game Instance, subsystems, actors, components and their variables, with the Behaviour Trees, the **Audio** voices playing, the **Sprite Clips** actors show and each **Animation Graphs** state; voices, clips and graphs are named for their actors. **Changes** lists what was added, removed or changed since the tick before, under the object it belongs to. **Raw** shows the recorded text. Select a value to read it in full and copy it.
- **Log** shows the logs and prints of the chosen tick and up to 29 ticks before it. Its buttons show only the errors or only the warnings.

**Engine Settings > Debugger > Trace > Trace Memory Budget (MiB)** limits a trace, from 1 to 256. Default 128. When the trace is full, its oldest ticks are dropped and recording continues; the **Timeline** says how many. A single tick larger than the whole budget stops recording; the ticks before it are kept.

**Engine Settings > Debugger > Trace > Traces Kept** sets how many traces each project keeps on this device, from 1 to 50. Default 10. Recording another deletes the oldest beyond that number, except traces open in a tab. Traces are stored in the editor's own data on this device, never in the project folder, so version control never sees them.

## Related

- [Debugging](index.md)
- [Console](console.md)
