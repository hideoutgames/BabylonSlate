# Debugging

Play mode has tools to pause and step the game, watch performance, inspect live actors and print values from your scripts.

## The Play toolbar

While the game runs, a small toolbar at the top right of the game view has these buttons. Hover or long-press one to see its name.

| Control | Use |
| --- | --- |
| **Pause** / **Resume** | Freezes and continues game time, physics and sound. The game has the keyboard again once it goes on. |
| **Step One Tick** | While paused, advances the game by one tick. |
| **Stats** | Shows or hides [Stats](#stats). They start hidden each time you play; the `showfps` [console](console.md) command does the same as the button. |
| **Debug Tools** | Opens the [debug tools](#the-debug-tools): the console, the Inspector and the Profiler. |
| A red button with a time | Shows while the [Profiler](profiler.md) records. It stops the recording or the trace and opens the result. |
| **Stop** | Ends Play and returns to the editor at once: its open Scenes stay in memory, paused, while the game runs. With **Drop Editor World During Simulation and Play** on in **Engine Settings > Viewport**, Play frees them to leave the device's graphics memory to the game, and Stop loads them again. |

### Hide the toolbar

Turn off **Play Toolbar** in **Engine Settings > Debugger** to see a game without the toolbar over it, for example over its own menus and scores. Then stop **Play** this way:

- With a keyboard, press <kbd>Esc</kbd> ([Stop with Esc](#stop-with-esc)).
- On a touch device, double-tap the game with one finger. The two taps have to be at the same place, within the **Double-Tap Time** of [Accessibility](../editor/settings.md#accessibility). The game gets them too, so keep the toolbar while you play a game that uses quick taps. While you type in a text field of the game, taps stay with it.

While the game is paused, as with **Pause on Play**, the toolbar shows, so you can resume it. **Stats** and the debug tools open from the toolbar only, so turn it back on to use them; **Stats** you opened while paused stays when the game goes on. Simulate and Preview Build always keep their controls.

## The debug tools

**Debug Tools** opens a panel with a tab for each tool, starting with the one you used last:

- **Console** shows the game's log and runs [commands](console.md).
- **Inspector** shows the live game's objects and their values ([Inspector](#inspector)).
- **Profiler** records performance, single frames and traces ([Profiler](profiler.md)).

The panel fills the screen. Its **Half Height** button makes it cover the lower half only, so you see the game and its toolbar above it: press the game to give it the keyboard back and play on, and drag the panel's top edge to set another height. **Full Screen** fills the screen again. The panel opens the way you left it, the next time you play too.

The game keeps running behind the panel. Over the whole screen the panel has its own **Pause** and **Step One Tick**, since it covers the toolbar. Close it with **Close** or <kbd>Esc</kbd>. When a [breakpoint](#breakpoints) or an error stops the game, the panel makes way for the graph the editor opens.

Simulate offers the **Console** alone, as the editor has its own [Inspector for a Simulation](#simulation-inspector). A Preview Build offers the **Console** and the **Profiler**.

## Stop with Esc

Press <kbd>Esc</kbd> to stop **Play** or a Simulation. It does what **Stop** does, whether the keyboard is in the game or elsewhere in the editor, and while the game runs, is paused or is stopped at a breakpoint.

When something open uses <kbd>Esc</kbd>, it takes the press, and the next press stops:

- An open menu, list, dialog or window closes. (A tooltip closes too, but the same press still stops.) In the [debug tools](#the-debug-tools), <kbd>Esc</kbd> closes their panel.
- A text field you are typing in keeps <kbd>Esc</kbd>, for example to cancel a rename. This includes a game's [Text Input](../components/2d-text-input.md) and [Numeric Input](../components/2d-numeric-input.md).
- An open [Dropdown](../components/2d-dropdown.md) list in the game closes.
- A mouse [locked to the game](../input/index.md#mouse-lock) is let go, so you can reach the toolbar and the rest of the editor.

<kbd>Esc</kbd> is reserved by the editor while you play there: the game does not receive it, so an <kbd>Esc</kbd> binding in an [Input Action](../assets/input-action.md) or a key event for it does nothing in **Play** or **Simulate**. Packaged games and [Preview Build](../publishing/preview-build.md), which runs the packaged game, give <kbd>Esc</kbd> to the game like any other key; stop a preview with its **Stop** button.

## Choose how to play

The **Debug** menu next to **Play** sets how the game starts. Set it before pressing Play: the menu is out of reach while the game covers the editor.

| Item | Default |
| --- | --- |
| **Play Mode** | **Play**. **Preview Build** plays a packaged build instead ([Preview Build](../publishing/preview-build.md)); **Simulate** runs the open scene inside the editor viewport. The **Play** button shows the mode you chose, and Haptic remembers it. |
| **Start in Open Scene** | On. Starts from the open scene; off starts from the project's Startup Scene. Simulate always uses the open scene. |
| **Start Paused** | Off. Starts the game paused, ready for **Step One Tick**. |
| **Profiler…** | Opens the [Profiler](profiler.md) without a game, to look at recordings you kept or saved. |
| **Recent Traces** | Opens one of the project's kept [traces](profiler.md#trace-recording) again. |
| **Run Git Benchmark…** | iPad, iPhone and Android, with **Engine Settings > Debugger > Debug Mode** on. Times Git on this device against a repository you can push to and shows the results to copy. It pushes a new `haptic-benchmark-…` branch there as your signed-in account; delete it afterwards. |

**Simulate** needs an open world scene. Whether its changes are kept when you stop is set by **Keep Simulation Changes** in **Engine Settings > Debugger**. When something cannot be kept, such as a variable that holds an object created while the game ran, a dialog names the actor, component and property, and you can retry or discard the changes.

## Simulate controls

While a Simulation runs, its controls sit in the toolbar where **Simulate** was:

| Control | Does |
| --- | --- |
| **Pause** / **Resume** | Freezes gameplay so you can inspect values that would otherwise keep changing. |
| **Stop** (red) | Ends the Simulation. Its tooltip says whether your changes are kept or discarded. |
| **Game** / **Edit** | One button showing the current input; tap it to switch. **Game** sends keys, touch and the mouse to the game. **Edit** lets you select, inspect and move runtime objects with the **Move**, **Rotate** and **Scale** tools in the viewport. Only this button switches with the mouse or touch: clicking the viewport sends the click to the game, and **Stats**, **Console** and the rest of the editor keep the current input. While the game has the keyboard (after you click it), pressing <kbd>Tab</kbd> also switches to **Edit**; in the console, <kbd>Tab</kbd> stays with the console. <kbd>Esc</kbd> stops the Simulation ([Stop with Esc](#stop-with-esc)). |
| **Return to Scene** | Appears when another tab is open, and brings the simulated scene back. |
| **Debug Instance** | Appears while a Class, Behaviour Tree or Animation Graph is open. Picks which object's graph run you watch ([Watch a graph run](#watch-a-graph-run)). |

While the Simulation is paused, a separate group of debugging controls sits to the left of these:

| Control | Does |
| --- | --- |
| Asset name | Appears after a breakpoint stopped the Simulation, naming the Class, Behaviour Tree or Animation Graph it stopped in. A long name is cut short with an ellipsis; its tooltip names the event or function, the node and the object. Choose it to open the node again. |
| Error text | Appears in the same place after an error stopped the Simulation. Its tooltip names the asset and shows the whole text. Choose it to open the node or asset again. |
| **Step Back** / **Step Forward** | Walk through the nodes the watched object ran, one at a time ([Step through a run](#step-through-a-run)). |
| **Next Frame** | Advances the Simulation by one tick and pauses again. The view shows the new tick. |

The editor camera you move in **Edit** does not change the game camera. Authored documents stay read-only until you stop; a Code tab says so above the code.

### Simulation Inspector

While a Simulation runs, the simulated scene's **Inspector** shows the runtime object you select in the **Outliner** or, in **Edit**, in the viewport: its **Local Transform**, then its properties and variables, and for a component the parameters of its Material or particle system. **Search Runtime Properties** filters them; a long list shows one page at a time.

- An edit changes the running game at once. The line under the field reads **Pending…**, then **Applied**, or says why it failed.
- Numbers, text, checkboxes, vectors and colors can be edited. Lists, maps and objects only show their value, an object its class or the asset it comes from.
- A property marked **Restart Required** only takes a new value in a new session, and a **Read-only** one cannot be changed.
- Pause before placing a moving actor, so gameplay does not overwrite its pose.
- **Inspect Value** shows the items of an array or map as they were when you chose it.

### Pause on errors

When a script throws, a [Log](../scripting/class/log.md) node writes an Error, or an [Assert](../scripting/class/assert.md) fails during a Simulation, the Simulation pauses at the end of that tick and opens the graph at the node that caused it; in a Code asset the line is underlined until you change the code. The toolbar shows the error's text until you resume or stop; choose it to open that place again. The rest of that tick still runs. Outside a tick, as in **Event Begin Play** or a button's click, the event that reported the error runs to its end first, including what it calls. A script that throws ends where it threw. Choose **Resume** to carry on, or **Next Frame** to advance one tick at a time. Play stops the same way and shows the editor ([Stop in Play](#stop-in-play)).

When a Class cannot be loaded at all, no script runs. The error names that Class, and the editor opens it.

Each node pauses the game only the first time: later errors from the same node add to its count in the **Preview Session Report** without pausing again. In a Code asset, each place that throws counts on its own (its line and column), so a different error in the same Code asset pauses again and gets its own entry; the same error thrown again only adds to its count. Turn this off with **Pause on Errors** in **Engine Settings > Debugger**.

### Breakpoints

A breakpoint stops a Simulation or Play when a node runs. You can set one on any node that execution reaches, such as an event, a function's entry or a node in an exec chain, in the event graph or functions of a Class, a [Scene Script or a Scene Layer Script](../scripting/scene-scripts.md), on any node of a [Behaviour Tree](../assets/behaviour-tree.md), and on any state or transition of an [Animation Graph](../assets/animation-graph.md)'s State Machine. Set one in any of these ways:

- Choose **Add Breakpoint** from the node's menu (right-click, or press and hold on touch).
- Select the node and press <kbd>F9</kbd>.
- Select several nodes and use either of the above: it adds a breakpoint to each selected node that has none. When they all have one, **Remove Breakpoint** (or <kbd>F9</kbd>) removes them all.
- With a mouse, click the faint tab that appears when you point at the node: beside the left end of its title bar, above the top-left corner of a Behaviour Tree node, or in the top-left corner of a state.
- For a transition, select it or its state and choose **Add Breakpoint** in the **Inspector**. A Both Ways transition has **Add Reverse Breakpoint** for its other direction.

A red tab with a stop sign then marks the node, and a red ring marks a transition (either direction of a Both Ways pair). A striped tab or a faint ring means the breakpoint is disabled: it is kept but does not stop. Click a node's tab to remove its breakpoint. The node's menu has **Remove Breakpoint**, **Disable Breakpoint** / **Enable Breakpoint** and **Edit Breakpoint…**, and shows each one's [shortcut](../start/shortcuts.md#play). With several nodes selected, **Disable Breakpoint** turns off all their breakpoints if any is on, and **Enable Breakpoint** turns them all on; **Edit Breakpoint…** edits the node you opened the menu on.

When any object runs a node that has a breakpoint, the Simulation finishes that tick, pauses and opens the graph at the node. An event that runs between two ticks, such as a button's **On Click**, also runs to its end first, with everything it calls, so a breakpoint never changes what the game does. Nothing new starts until you resume or advance a tick. The toolbar names the asset it stopped in; its tooltip adds the event or function, the node and the object. Choose the name to open the node again. **Debug Instance** switches to that object, and the frame it stopped in lights up in orange: every node it ran in that asset's graphs that tick, with their pin values, ready to [step through](#step-through-a-run). For an event between two ticks, that is what it ran since the last one. Choose **Resume** to carry on, or **Next Frame** to advance one tick at a time; the toolbar keeps naming the stop until you resume or another breakpoint stops the game. If several breakpoints are hit in the same tick, the Simulation stops at the first. You can add, remove and disable breakpoints while a Simulation runs, even though the graph is read-only, and they apply from the next time the node runs.

In a Behaviour Tree, a breakpoint stops when its node starts running and when it fails, whether by its own result, a decorator, a Time Limit or an abort. A node that keeps running into the next tick does not start again; a breakpoint on the root stops at the start of every pass through the tree. The toolbar names the tree, the node, **Started** or **Failed**, and the actor, and **Debug Instance** switches to that actor.

In a State Machine, a state's breakpoint stops when the graph enters the state: when it starts in it, when a transition enters it (a transition back to the same state too), or when [Jump to State](../scripting/class/jump-to-state.md) sets it. A transition's breakpoint stops when the transition is taken. The toolbar names the graph, the state or transition, **Entered** or **Taken**, and the actor.

The **Breakpoints** window, opened from the **Windows** menu, lists every breakpoint in the project, including those in assets you have closed. From it you can switch a breakpoint on or off, remove it, or open its node to edit it. It also has **Enable All**, **Disable All** and **Remove All**.

Breakpoints are kept with the project on this device, not in its assets. Setting one never changes a document. Preview Build and exported games never stop at them.

#### Conditions and hit counts

**Edit Breakpoint…** (in the **Inspector** for a transition) sets when a breakpoint stops:

- **Condition** (Class graph nodes only): one comparison on one of the node's pins, such as **Health** **≤** `0`. Pick an output, or an input that has a wire; an input without one always holds the same value. Numbers compare with `=`, `≠`, `<`, `≤`, `>` and `≥`, true/false and text values with `=` and `≠`, and object pins with **Is Valid** and **Is Not Valid**, which treat a destroyed object as not valid. A run of the node counts once, the first time the node reads (or produces) a value that meets the condition, whichever object runs it. Vectors, structures, arrays and wildcard pins can't have a condition.
- **Stop Only on Hit**: the breakpoint stops only on that run, counting the runs that meet its condition (or every run without one), for every object. With **Stop Only on Hit** at `3`, it stops on the third run and not again.

Counting starts with each Simulation or Play, and starts over when you change the breakpoint or switch it off and on. If another breakpoint already stopped the tick in which the counted run happens, the Simulation stops at that one instead. The **Breakpoints** window shows each breakpoint's settings next to its node, such as **Counter ≥ 2, Hit 3**.

### Stop in Play

When Play reaches a breakpoint or an error, the game pauses (its time, physics and sound) and hides behind the editor, which opens the graph at the node. **Debug Instance** shows the object that stopped. The toolbar shows:

| Control | What it does |
| --- | --- |
| **Resume** | Returns to the game and carries on. The game runs one tick before it shows again, so if that tick stops at another breakpoint or error, the editor simply moves to the new stop without the game appearing in between. |
| **Stop** | Ends Play. |

To their left sits the same group of debugging controls as in a paused Simulation: the name of the asset a breakpoint stopped in or the text of the error, **Step Back**, **Step Forward** and **Next Frame** ([Simulate controls](#simulate-controls)). At a breakpoint, the frame Play stopped in lights up on the graph, even though nothing was watched while the game ran. At an error it does not: **Nothing Recorded Yet** shows beside **Step Back** until you choose **Next Frame**.

The **Debug** menu stays available. Documents are read-only until you choose **Resume** or **Stop**, and the **Content Browser** renames, moves and deletes nothing until then. **Project Settings** can't be changed either. You can still import assets, and add, remove and disable breakpoints. The Scene view does not redraw until Play ends.

## Watch a graph run

While a Simulation runs, open a Class, a Scene or Scene Layer in Script mode, a Behaviour Tree or an Animation Graph to see it run for one object, the way a debugger would.

**Debug Instance** lists the live objects that run the open document:

| Open | Lists |
| --- | --- |
| Class | Every live object whose class is exactly the open Class: actors, components, the Game Instance and subsystems. An object of a subclass is not listed here; open the subclass instead. |
| Scene or [Scene Layer](../scenes/scene-layers.md) in Script mode | The loaded copies that run its script: the Scene itself and each copy a [Scene Streaming](../scenes/streaming.md) actor loaded, or each copy of the layer. |
| [Behaviour Tree](../assets/behaviour-tree.md) | The actors that run the tree through a [Behaviour Tree component](../components/behaviour-tree.md). An actor with several Behaviour Tree components runs only the first, so only that one counts. |
| [Animation Graph](../assets/animation-graph.md) | The actors that run the graph through an [Animation Graph component](../components/animation-graph.md), once for each such component. |

Objects with the same name show the start of their id after the name, and a Class component shows its actor in brackets. The list holds the first 128 objects.

- It starts on the first object in the list, shows **None** when there are none, and moves to the first remaining object when the one you watch is destroyed. Choose **None** to stop watching; it stays on **None** until you open another document.
- Pick another object at any time. The graphs show only the object you picked.
- Changing the open document, or opening a Class that has no objects (a function library, for example), changes or removes the list.

When a node runs for that object, its outline turns orange and fades over a quarter of a second. Each new run starts the fade again, so a node that runs every tick stays lit. The wires and pins involved light up with it. With reduced motion turned on in your system settings the highlight does not fade: it stays lit for the same time, then clears. While the Simulation is paused, what ran last stays lit until you resume.

### Classes and Animation Object graphs

The execution wire that was taken lights up, and so do the data wires the node read, including those that pass through [pure nodes](../scripting/index.md#nodes-and-pins). Nodes without execution pins never get an outline of their own.

Hover a data pin on a computer (the tip opens at once), or tap its name on a touch screen (tap it again, or anywhere else, to close it), to see the last value it held: `3.5`, a piece of text, the path of a Tag, or the class and id of an object. Numbers show four decimals at most and long text is cut after about 100 characters. A pin that has not run yet shows **No value yet**. A pin that is not wired shows the value typed on the node itself, so it has no tip. Pins inside a chain of [pure nodes](../scripting/index.md#nodes-and-pins), such as a variable getter feeding a **Multiply** that feeds a **Clamp**, show the value of the chain's latest run, so you can follow a value from link to link. A pure node that nothing ran through has no value yet.

An Animation Graph's **Animation Object** window works the same way for the object you picked.

### Behaviour Trees

Every node the tree works on in a tick lights up, along with the wire down to each child it starts or resumes. A task that keeps running stays lit. The composites above it light when they start and each time a child hands control back.

Each node also shows its status for the object you picked: **Running** for every node on the active branch, otherwise the **Success** or **Failure** of its last run. A node that has not run yet shows nothing. Hover a node on a computer, or tap it on a touch screen, to read its status in a tip.

The **Blackboard** window lists the current values of the object's Blackboard.

### Animation Graph State Machines

The State Machine's canvas lights each state it plays in a tick: the active state, and the state a blend is leaving, whether or not they play a clip. A transition's wire lights up when the transition is taken. A Both Ways pair is one wire, so it lights for either direction. [Jump to State](../scripting/class/jump-to-state.md) changes the active state without a transition. Transition rule graphs and state graphs do not show a run.

**Variables** and **Preview Values** show the current value of each of the graph's variables for the object you picked. The **Preview** window keeps playing on its own values.

### Watches

The **Watches** window, opened from the **Windows** menu of a Class or of a Scene or Scene Layer in Script mode, keeps chosen values of the object you picked in view:

- To watch a pin, choose **Watch Pin** in the menu of a node in a Class or script graph, then the pin. It lists the node's outputs and the inputs that have a wire. Choose the pin again to stop watching it. You can also right-click the pin itself (hold it on touch) and check **Watch Pin** in its menu; both menus show the same watches.
- To watch a variable, choose **Add Watch** in the variable's menu in the **Class** panel (the **Script** panel in Script mode). Inherited variables work too. A function's local variables and a component's variables can't be watched.

Each row shows the latest value, as text with the same limits as a pin's tip. A variable updates whenever it changes, even when another object's script changes it. While the Simulation is paused, values hold, and **Next Frame** updates them. While you [step through a run](#step-through-a-run), pin watches show the value at that step; variables keep their latest value. Instead of a value, a row shows:

- **Not Debugged** when no Simulation, or Play stopped in the editor, is showing that Class or script. Watches update only for the one you have open, and running Play updates none until it stops at a breakpoint or an error.
- **No Object** when **Debug Instance** is **None**.
- **No Value Yet** before the node has run for the object.

**Remove All** clears the list. Watches are kept with the project on this device, like breakpoints.

### Step through a run

While a Simulation, or Play stopped in the editor, is paused, the toolbar's debugging controls walk through the nodes the object you picked in **Debug Instance** ran, one at a time and in order:

- **Step Back** goes to the node that ran before. From the live view it starts at the last node of the latest tick, and it crosses into earlier ticks, as far back as the last 8.
- **Step Forward** goes to the node that ran next. At the newest one it runs the game for one more tick and stops at that tick's first node.

Between the two buttons the toolbar names the tick and the step, such as **Tick 120, Step 4 of 17**, and shows **Past** while you look at an earlier step. At each step the graph opens at the node, a function's graph too, and lights the path that tick took up to it. When the node is in a Class the object inherits from, that Class opens and **Debug Instance** stays on the object, until you resume or open another document yourself. Pin tips and pin watches show the values they had at that step. Stepping back only reviews what was recorded; it never rewinds the game.

A tick keeps its first 200 steps. When it ran more, its last recorded step says **Later Steps Not Recorded**. The toolbar says **Nothing Recorded Yet** until the object has run a tick while being watched. After a breakpoint stop, the tick it stopped in is already recorded, even for an object **Debug Instance** was not following; that recording covers the graphs of the asset the breakpoint is in. Resuming, or a tick that runs some other way, returns to the live view.

On a narrow window, **Step Back** and **Step Forward** move into the toolbar's **More Actions** menu, as does the asset name.

The graphs stay read-only: watching never changes your assets or the running game. Outside a Simulation a graph shows no highlights and no tips, and editing it works as always. Simulation and Play compile Class graphs and Animation Object graphs with these checks; while nothing is watched or set, each costs a quick check per node. While breakpoints are set, objects running an asset with a breakpoint also record each tick in that asset's graphs, so a stop can show the frame it stopped in; the recording is dropped at the end of every tick that does not stop. Preview Build and exported games do not include them, so they pay nothing for it.

## Stats

Stats is one line of plain text in the corner of the game: the frame rate, with the time between frames beside it. The rate is green while the game keeps the rate it is paced at, yellow when it runs slower and red when it falls well below it. Play, Simulate, Preview Build and exported games that include the debugger show the same line, and it updates five times a second.

In Play and Simulate, the arrow on the line opens it into a panel with the timings, and closes it again. Stats opens the way you left it, also after you restart the editor. The panel has:

- A graph of the last ten seconds of play, with a bar for the slowest tick of each fifth of a second: **Script** and **Physics** stacked, against a dashed line for the [frame budget](#frame-budget). A tick over the budget is red.
- Six numbers that say where the time goes:

| Number | Shows |
| --- | --- |
| **Script**, **Physics** | Their time per tick. A tick is one game frame: its logic once and the physics steps that fell in it. Both turn red when together they take more than the budget. |
| **Render** | The time the editor or browser needs to prepare and send a frame to the GPU, averaged over the last 30 frames drawn. |
| **GPU** | The GPU's own time, where the browser can measure it. |
| **Draws** | The last frame's draw calls. |
| **Memory** | What the game's textures and geometry take. |

**Details** under the numbers shows and hides the rest, a section for each part. The `stat unit`, `stat memory`, `stat draws` and `stat threads` [console commands](console.md) open the panel with one section each, in Preview Build and exported games too. A panel taller than the game goes on in columns beside it. On a small screen that has no room for another column the last sections are left out: show the one you need with its command.

### Frame budget

A frame's budget is the time between the game's frames less 1 ms: 15.67 ms at 60 frames a second, 10.11 ms at 90, 7.33 ms at 120 and 5.94 ms at 144. With a frame cap, the game runs on whole refreshes of the display, so a cap of 60 on a 144 Hz display runs at 48 frames a second and gets 19.83 ms. Until the display's rate is measured, in the first moments of Play, the budget assumes 60 frames a second.

### Timing

**Timing** (`stat unit`) starts with the **Budget**: what script and physics take of it, or **Over Budget** in red. **Frames** counts game frames per second, **Steps** physics steps per second (the **Physics Rate** while frames keep up) and **Step Time** the physics time per step. The other rows split the script time into the tick's phases: **Game** (the Game Instance), **Subsystems**, **Actors**, **Components**, **Objects** (ticking created objects), **Post-Physics**, **Systems** (Delays, Behaviour Trees, Animation Graphs and crowds) and **GC** (collecting created objects, on the ticks it runs). **Snapshot** is the time to hand the game's state to the view.

All times are averages over the ticks since Stats last updated. That keeps the fractions of a millisecond on a device whose clock counts only whole milliseconds, such as Safari and the iPad app.

### Memory

**Memory** (`stat memory`) shows the game's **Textures** and **Geometry**, **Kept Scenes** (about how much [Persistent State](../scenes/streaming.md#keep-a-scene-as-it-was) keeps of unloaded scenes, once it keeps any), **Objects** (how many objects made by [Create Object](../scripting/class/create-object.md) are alive), **GC** (how long the last collection took) and what the device reports:

- In Chrome and other browsers built on it, **JS Heap** is the memory of the page's JavaScript, in Play that of the editor.
- In the desktop app, **Renderer** is the window's process and **GPU Process** the one that holds the game's textures and buffers.
- In the iOS and Android apps, **App** is the app's own process only: the system runs the web page in a separate process the app cannot measure. **Headroom** (iOS) is what the app may still allocate before iOS closes it, and **Free** is the device's available memory.

### Rendering

**Rendering** (`stat draws`) shows draw calls, meshes, textures, the CPU and GPU time of a frame, the draw calls into shadow maps and the resolution the game world draws at. **Meshes** and **Textures** count all that exist, also what does not draw now: levels of detail, render targets and what the engine makes for itself. **Frames in Flight** counts the drawn frames that wait for the GPU against how many may, and **Frames Skipped** those that did not draw because of it.

**Passes** splits the last frame's draw calls by what drew them, listing only the parts that drew. **Objects** is the main scene pass, **Geometry** the extra scene pass ambient occlusion, reflections, volumetric lighting and screen-space shadows read, **Shadows** the shadow maps, **Captures** Render Target Captures, **Mirrors** Mirror surfaces, **Portals** what shows through [Portals](../components/portal.md), **Probes** Reflection Probes, **Water** the water's own passes (its scene copy, reflections and waves), **Outlines** the outline effect, **Post** post-processing, **Layers** Scene Layers and **Other** everything else. A capture, mirror, probe, water reflection or Scene Layer counts everything it draws, its own shadow maps included. The parts add up to the draw calls.

**Occlusion** shows while [occlusion culling](../graphics/index.md#occlusion-culling) works: **Culled** counts the objects it left out of those it tested, **Triangles** what it drew to test them and **Time** what that took. It says **Idle** while it finds nothing to leave out and runs only now and then, and **Runs** says how often.

**Portals** shows in a scene with [Portals](../components/portal.md): **Views Drawn** counts the views the last frame drew, and **Through Others** those of them seen through another Portal. The rest say why the others drew none: **Facing Away**, **Out of View**, **Hidden** behind something, **Too Far**, **Too Small**, **Unlinked**, or **Past the Limit** of Max Recursion or views per frame. A Portal is counted again for each view that asks for it.

**First Draws** counts the shaders the game drew for the first time after the scene appeared, **Prepared at Load** how many of those were prepared while the scene loaded, **Load Programs** the shader programs there were when the load ended, and **Worst Frame** the longest frame that drew one. Drawing a shader for the first time can make that frame much longer on some devices, so the row is red once such a frame took more than 100 ms. Frames drawn while a scene loads are not counted.

**Programs** counts the shader programs there are now. **Material Builds** counts the materials in use, with each instance and variant, and **Material Programs** the different programs those share.

**Reduced Quality** lists the quality settings this device draws below what you asked for.

### Threads

**Threads** (`stat threads`) shows the messages per second between the game and the view, the live actors and the tick count.

## Inspector

The Play **Inspector**, one of the [debug tools](#the-debug-tools), lists the Game Instance, subsystems, actors and their components. Select one to see its **Transform**, **Identity** and **Variables**. Values follow the running game and are read-only; the panel's title line names the tick they are from. Pause the game to read values that keep changing.

For a selected actor you can also:

- **Use Camera**: view the game through the actor's camera, when it has a Camera component.
- **Destroy Actor**: remove it for this session. The scene itself does not change.

## Print and Draw Debug

| Node | Use |
| --- | --- |
| [Print](../scripting/class/print.md), [Print String](../scripting/class/print-string.md) | Shows a value as text on the game view. Use **Key** to update one line in place instead of adding lines. |
| [Log](../scripting/class/log.md) | Writes a message to the **Output Log** with a severity. |
| [Assert](../scripting/class/assert.md), [Assert Equal](../scripting/class/assert-equal.md), [Assert Is Valid](../scripting/class/assert-is-valid.md) | Report an error for the node when a check fails, so a broken assumption shows up in the **Output Log** and the **Preview Session Report**. |
| [Draw Debug Line](../scripting/class/draw-debug-line.md), [Draw Debug Box](../scripting/class/draw-debug-box.md), [Draw Debug Sphere](../scripting/class/draw-debug-sphere.md) and other Draw Debug nodes | Draw shapes in the world for a set **Duration**. |

Print, Assert and Draw Debug nodes are **Development Only** by default: release exports leave them out. Set a node's **Node State** to **Enabled** in the **Inspector** to keep it in the exported game, or **Disabled** to stop it running anywhere ([Node states](../scripting/index.md#node-states)).

## After Play

Errors and warnings from the session appear in the **Output Log** window, which stays on its newest line until you scroll up; scroll back to the end to follow it again. It keeps its newest 500 lines, those of earlier sessions too, until you press **Clear**. When Play, Simulate or Preview Build stops after errors or warnings, the **Preview Session Report** opens at the top right of the editor (centered on a phone). It lists the entries under the asset that reported each one; the groups start collapsed.

- Select an entry to open the asset that caused it. A Class opens at the node, including a node inside a function, a behaviour tree opens at the node, and a Code asset opens at the line.
- Under its message an entry names the asset, then the node. An error in code adds the line and column, such as **WordTools › Line 12:5**; one in an [Execute Script](../scripting/class/execute-script.md) node adds the line.
- When something a script loads while the game runs cannot be prepared, such as a Scene Layer it creates or a Class it spawns, the entry names what was loaded and why, for example `Scene Layer "HUD" could not be created: Class "Widget" does not compile. Widget no longer has the function Appear.` It sits under the asset that does not compile and opens at the node with the error. Each further compile error in that load gets its own entry at its own node.
- A Material that does not compile never stops the game: its objects draw a [pink and black checkerboard](../graphics/materials.md#materials-that-do-not-compile). Its entry names the Material, the node and the shader error, and opens the Material, for example `Material "Rock", node "Custom GLSL": Fragment GLSL, line 2: 'Tint' : undeclared identifier`.
- A long message wraps onto up to three lines, so its cause stays visible. Right-click or long-press an entry for **Copy Error** (the message) and **Copy Details** (the message, its location and the error stack).
- The report stays open while you work through the entries, and the editor behind it stays usable.
- An entry that names no asset, or one the project no longer has, shows **No Source**. Selecting it says why nothing opens. If an asset cannot be opened, for example while a Simulation is still stopping, the report says why; select the entry again.
- **Copy Report** copies every entry as text, with the error stack indented under each entry that has one. The button briefly reads **Copied**, or **Copy Failed** when the clipboard refuses the copy.

The report closes only when you close it: choose **Close** or the close button in its title bar, or press <kbd>Esc</kbd> while the keyboard is inside the report. Pressing the editor behind it, opening an asset from it, or pressing <kbd>Esc</kbd> in a graph or the viewport leaves it open.

## Runaway loops

**Project Settings > General > Infinite Loop Detection** (on by default) ends the game when the loops of graphs and [Code](../scripting/code.md) assets run more than **Loop Count** times (default 1,000,000) in one tick, all loops of the tick counted together, and reports the node, or the Code asset's line. Beside each pass of a loop, each node that runs in a graph counts too, so a loop with three nodes in it comes to the count after a quarter as many passes. A loop that waits (a **Delay**, an `await`) counts toward each tick it runs in. Play closes and opens the report at once. A Preview Build shows the game's error screen, as an export with **Bundle Debugger** on does, and opens the report when you press **Stop**. An export without Bundle Debugger follows the same two settings and counts passes alone, so with the same count it stops no loop earlier than Play does. Only a loop that waits at nothing but Development Only nodes runs in Play and ends that game, which leaves those nodes out. It checks only loops that may have lost their wait: a wire back or a [While Loop](../scripting/class/while-loop.md) that passes a [skipped node](../scripting/index.md) that would have waited, or a call of a function that can wait. Any other loop without an end makes that game stand still.

## In this section

- [Console](console.md): every console command.
- [Profiler](profiler.md): performance recordings, frame capture and trace recording.
