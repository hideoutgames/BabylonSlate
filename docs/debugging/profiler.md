---
asset: Trace
---

# Profiler

Record frame and tick timings, capture the render stages of one frame, and record a trace of the game to replay tick by tick.

## Open the Profiler

1. Turn on **Debug > Overlays > Profiler** before you play.
2. Press **Play**, or run a [Preview Build](../publishing/preview-build.md).
3. Tap **Profiler** in the toolbar over the game.

The **Profiler and Frame Debugger** window opens over the game. Opening it does not record anything. The game keeps running underneath, and the toolbar over it stays usable. Tap the game to play it again: it gets the keyboard back and the window stays open. Close the window with **Close** or <kbd>Esc</kbd>. **Stop Session** in the window ends Play or the Preview Build, as **Stop** does.

## Record performance

1. Tap **Record Performance**.
2. Play the part of the game you want to measure.
3. Tap **Stop Recording**, or wait: recording stops on its own after the **Recording Duration**, when its data budget is full, or when the session ends.

A recording keeps running when you close the window. While it runs, the toolbar over the game shows **Recording**; its **Stop Recording** button stops it and opens the window at its **Summary**. A recording that reaches its **Recording Duration** or fills its data budget opens the window at its **Summary** too.

You can also record by typing `profile start` and `profile stop` in the [console](console.md) window; `capture frame` captures a frame. **Execute Console Command** cannot run these.

A **tick** here is one game frame in the worker: the game logic once (Event Tick, input, timers and the other per-frame work) plus the physics steps that frame ran. Ticks per second follow the frame rate, so at 120 frames a second there are twice as many ticks as at 60, and script time per second grows with them. Physics keeps its **Physics Rate** in steps per second, so a tick's **Physics** time covers none, one or several steps (Event Physics Tick, the solver and contact events) and its average per second does not change with the frame rate.

Choose a view:

| View | Shows |
| --- | --- |
| Summary | **Frame Pacing**: median frame time, FPS and how many frames were slow. **Worker Tick**: median script and physics time, and how many ticks went over the frame budget: the time between the game's frames when you recorded, less 1 ms (15.67 ms at 60 frames a second, 7.33 ms at 120). The table also lists each phase of the tick: **Game Instance**, **Scene Subsystems**, **Actors**, **Components**, **Objects** (objects with the Tickable Object interface), **Physics**, **Post-Physics**, **Scene Systems** (Delays, Behaviour Trees, Animation Graphs and crowds) and **Garbage Collection** (collecting created objects). |
| Timeline | A chart of every frame, tick and GPU query and the game's memory on one time axis, with a **Markers** row for loading screens, scene changes and long tasks, then the samples as a table. |
| Scripts | Each Class's events and functions, with how often they ran and for how long, slowest first. See [Scripts](#scripts). |
| Frame Report | The result of **Capture Frame**. |

A recording, an exported one or a trace keeps the frame rate the game ran at, so it is judged by its own budget wherever you open it, even on a display with another refresh rate.

Only one recording or frame capture runs at a time. The window keeps your last five recordings and last five frame captures until you close the editor, so capturing a frame does not replace a recording. Very large recordings are kept fewer at a time. When it holds more than one, a second row picks which **Recording** or **Frame Capture** to show.

To compare two recordings, show the newer one in **Summary** and pick the older one in **Compare With**. Each row then shows the older value, the newer value and the change; a slower value is marked in red. The comparison stays while you record again, so you can record, change something, record, and compare. A saved recording you open joins the list under its file name, so you can compare with a baseline you exported earlier. **Copy** puts the result of the current view on the clipboard as JSON, **Export** saves it as a file (see [Saving exported files](../projects/index.md#saving-exported-files)), and **Open Saved Result** loads an exported recording or frame report.

In **Timeline**:

- The chart has a row for **Frames**, one for **Ticks**, one for **GPU** when GPU timing was on, and one for **Memory**, each with its own scale. **Memory** is the textures and geometry the engine has loaded, in MiB, sampled five times a second. Each tick sits under the frame that showed it. **Ticks** stack each tick's phases. A dashed line marks the budget: for **Frames**, the time between the game's frames when you recorded; for **Ticks**, that time less 1 ms.
- **Markers** shows loading screens, scene changes and **Long Tasks**: stretches of 50 ms or more when the browser's main thread was busy, which can stall input and frames. Safari does not report long tasks.
- **Metric** picks what **Frames** shows: **Frame Time**, **Preparation**, **Submission** or **Draw Calls**. **Script** or **Physics** shows that part of each tick instead of its phases.
- Hover a bar to read its sample. Tap or click it to select it: the table switches to its frames or ticks, and the details show the sample with the tick its frame presents, or the first frame that presented the tick. The arrow keys move to the previous or next sample.
- Drag across the chart to select a time range. A summary then shows each row's count, median, p95 and maximum in that range, and how many samples went over budget. **Clear Range** or <kbd>Esc</kbd> removes it.
- **Completed Frames**, **Runtime Ticks**, **GPU Queries** and **Memory Samples** choose the table. **Memory Samples** lists texture and geometry bytes apart. **Previous Over Budget** and **Next Over Budget** jump between slow samples, and the **Sample** field selects one by number. On a narrow screen the sample's details sit under the table.

### Scripts

**Scripts** lists every Class whose scripts ran while recording, slowest first, and under each one its events, functions and transition rules:

| Column | Shows |
| --- | --- |
| Calls | How many times it ran, counting every object of the Class. |
| Total | Its time over the whole recording, in milliseconds. |
| Per Tick | **Total** divided by the recorded ticks: its average share of a tick. |
| Worst Tick | The most time it took in a single tick. |
| Share | Its part of all the time scripts ran while recording. |

Each row counts its own time. When **Event Tick** calls a function, the function's time is on the function's row and not on **Event Tick**'s, so a Class's rows add up to the Class. A latent event or function is timed until its first wait, such as a **Delay**. Very short calls are measured with the browser's clock, whose steps can be longer than the call, so trust totals over many calls more than one call's time.

Search filters by Class, event or function name. Tap an event or function to open its graph at its first node, including after Play has stopped. A recording made in a [Preview Build](../publishing/preview-build.md) measures scripts too. Nothing is measured while you aren't recording.

## Capture a frame

Tap **Capture Frame**, in the window or in the toolbar over the game. Haptic waits for the next complete frame and lists every render stage in the order it ran, with its timing, draw calls and render targets. A paused game can be captured too.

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

1. During Play, open the [console](console.md) and type `snapshot start`.
2. Play through the problem.
3. Type `snapshot stop`, or stop Play.

When Play ends, the trace opens as a read-only document with three windows:

- **Timeline** charts script and physics time per tick against the frame budget (the time between the game's frames when you recorded, less 1 ms), on the same chart as the Profiler's [Timeline](#record-performance). Each bar is the slowest tick of the frames it covers; hover one to read it, and tap it to select its frame. The **Markers** row shows the frames that recorded logs, prints or input. The selected frame's summary adds its publish time. Scrub or step to any frame, zoom in around it, or jump between ticks that went over budget.
- **Snapshot** shows the game instance, subsystems, actors, components and their variables at the selected frame, with the Behaviour Trees, the **Audio** voices playing, the **Sprite Clips** actors show and each **Animation Graphs** state. Voices, clips and graphs are named for their actors. **Changes** lists what was added, removed or changed in any of them since the previous frame. Traces recorded before audio, sprite clips and Animation Graphs were kept show none of them.
- **Log** shows the logs and prints of the selected frame and up to 29 frames before it.

To open a trace again later, choose **Debug > Recent Traces**. It lists the traces the project keeps, newest first.

**Engine Settings > Debugger > Trace > Trace Memory Budget (MiB)** limits a trace, from 1 to 256. Default 128. When the trace is full, the oldest frames are discarded and recording continues. A single frame larger than the whole budget stops recording; the frames before it are kept.

**Engine Settings > Debugger > Trace > Traces Kept** sets how many traces each project keeps on this device, from 1 to 50. Default 10. Recording another deletes the oldest beyond that number, except traces open in a tab. Traces are stored in the editor's own data on this device, never in the project folder, so version control never sees them.

## Related

- [Debugging](index.md)
- [Console](console.md)
