# Events

Events start execution chains. The engine fires lifecycle events, components fire their own events, and you can define custom events that graphs call by name.

## Add an event

In the **Class** window, tap **+** next to **Events**. The **Add Event** menu lists:

- **New Event**, which creates a custom event.
- The lifecycle events of the class, listed below.
- Events of the class's components, under a heading for each component: **Event On Click** under **Component: 2D Button** adds the node **Event On Click (2D Button)**. Each component gets its own event.
- Custom events inherited from the parent class.

Each event can be on the graph only once. The **Events** section lists the events on the graph; tap one to jump to it. A second copy, such as two **Event Tick** nodes or two custom events with the same name, is a compile error. Keep one and use a [Sequence](class/sequence.md) to run several chains. Component events count per component, and input events per Input Action or Input Axis.

**Add Event** leaves out the events the graph already has. **Add Node** lists them too: choosing one selects the event on the graph and brings it into view instead of adding a second. When you dragged a wire to open **Add Node**, the wire goes on that event; an execution wire only when the event does not run anything yet.

Copying an event never breaks this rule; see [Copy and duplicate events](#copy-and-duplicate-events).

## Lifecycle events

| Parent class | Events |
| --- | --- |
| **Actor**, **Actor Component** | [Event Begin Play](class/event-begin-play.md), [Event Tick](class/event-tick.md), [Event Physics Tick](class/event-physics-tick.md), [Event On Actor Destroyed](class/event-on-actor-destroyed.md) (called **Event Destroyed** on components), and on actors [Event On State Restored](class/event-on-state-restored.md), [Event On Portal Traveled](class/event-on-portal-traveled.md) and [Event On Navigation Generation Finished](class/event-on-navigation-generation-finished.md) |
| **Scene Layer Actor** | The Actor events but State Restored, Portal Traveled and Navigation Generation Finished, [Event On Scalability Changed](class/event-on-scalability-changed.md), [Event On Scene Layer Actor Switched to](class/event-on-scene-layer-actor-switched-to.md), [Event On Scene Layer Actor Switched From](class/event-on-scene-layer-actor-switched-from.md) |
| **Game Instance**, **Game Subsystem** | [Event On Init](class/event-on-init.md), Tick, [Event On End](class/event-on-end.md), [Event On Game Loaded](class/event-on-game-loaded.md), Scalability Changed, [Event On First Scene Loaded](class/event-on-first-scene-loaded.md), [Event On Scene Start Loading](class/event-on-scene-start-loading.md), [Event On Scene Finish Loading](class/event-on-scene-finish-loading.md), [Event On Scene Exit](class/event-on-scene-exit.md), Navigation Generation Finished |
| **Scene Subsystem** | On Init, Tick, On End, [Event On Scene Loaded](class/event-on-scene-loaded.md), [Event On Streamed Scene Loaded](class/event-on-streamed-scene-loaded.md), [Event On Streamed Scene Unloaded](class/event-on-streamed-scene-unloaded.md), [Event On Scene Layer Added](class/event-on-scene-layer-added.md), [Event On Scene Layer Removed](class/event-on-scene-layer-removed.md), [Event On Scene Actor Spawned](class/event-on-scene-actor-spawned.md), [Event On Scene Actor Destroyed](class/event-on-scene-actor-destroyed.md), Navigation Generation Finished |
| **Object** | On Init, and Tick with the **Tickable Object** interface. See [Objects and lifetime](object-lifetime.md). |
| **Debug Command** | [Event On Command Run](class/event-on-command-run.md) |
| **Editor Utility Object** | [Event On Editor Begin Play](class/event-on-editor-begin-play.md), [Event On Editor Startup](class/event-on-editor-startup.md), [Event On Scene Open](class/event-on-scene-open.md), [Event On Scene Saved](class/event-on-scene-saved.md), [Event On Editor Shutdown](class/event-on-editor-shutdown.md) |
| **BT Task** | [Event On Activate](class/event-on-activate.md), [Event On Tick](class/event-on-tick.md), [Event On Abort](class/event-on-abort.md) |
| **BT Decorator** | [Event On Evaluate](class/event-on-evaluate.md) |
| **BT Service** | On Tick |
| **Rich Text 2D Appear Mode** | [Event On Letter Appear](class/event-on-letter-appear.md) |
| **Rich Text 2D Letter Effect** | [Event On Update Letters](class/event-on-update-letters.md) |

A [Scene Script](scene-scripts.md) has Begin Play, Tick, Physics Tick, Destroyed and On State Restored; a Scene Layer Script also has Scalability Changed.

When the Game Instance and subsystem events fire is described in [Game Instance and Subsystems](game-instance.md). Input events such as [Event Input Action](class/event-input-action.md) come from **Add Node**; see [Input](../input/index.md).

## Custom events

1. Choose **Create New Custom Event…** in **Add Node**: the new node's title opens for editing, so type a name and press <kbd>Enter</kbd>. Or tap **+** next to **Events** in the **Class** window and choose **New Event**: its name opens for editing there.
2. With the event selected, add **Outputs** in the **Inspector** for the values it receives. Int, Float and Vector outputs can have a **Unit**, shown on the Call node's value field.
3. To rename the event, double-click or double-tap the node's title, or choose **Rename Event** in its node menu (<kbd>F2</kbd>) or the **Inspector**: the title opens for editing on the node. <kbd>Enter</kbd> renames it and <kbd>Esc</kbd> keeps the old name. You can also double-click the event in the **Class** window to rename it there.
4. To run it, drag the event from the **Class** window onto the graph, or choose **Call** followed by its name in **Add Node**. This places a [Call Custom Event](class/call-custom-event.md) node with one input per output. Select several entries to drop a node for each.

Renaming an event renames every node that uses it: its Call nodes, a child class's override and its Call Parent Event, in this class and every other. Deleting the event in the **Class** window also removes the nodes of this class that use it, after asking you if there are any. Nodes in other classes stay, and so does every node when you delete the event's own node on the graph: **Compiler Results** reports each one that would run.

Two custom events of a class never share a name. A new event whose name is taken gets the first free number, so **New Event** adds **NewEvent**, then **NewEvent_1** and **NewEvent_2**; events added for an [Event Dispatcher](event-dispatchers.md) and pasted events are numbered the same way. A rename to a name another custom event has is refused.

To run a custom event on another object, drag from a pin that holds that object and choose its Call entry; the node gets a **Target** pin. For an event of this class the pin shows **Self** while it is unconnected, so the event runs on the running object; connect another object of the class to run it there. The caller continues straight away and does not wait for latent nodes inside the event.

A child class can override an inherited custom event by adding it from **Add Event**. It comes wired to [Call Parent Event](class/call-parent-event.md), which runs the parent's version. A child class cannot declare a custom event, function or variable of its own with the name of one its parent has: **Compiler Results** reports it, so rename it or override the parent's.

To let other objects run their events when something happens here, without this class naming them, declare an [Event Dispatcher](event-dispatchers.md). A custom event's square **Output Delegate** pin, at the right end of its title bar, binds it to one.

## Copy and duplicate events

**Paste** and **Duplicate** (<kbd>Mod</kbd>+<kbd>D</kbd>) copy a selection of nodes as new nodes with the same values and the wires between them. For events, each one stays on the graph once:

- A custom event gets a new name: **Open Door** becomes **Open Door_1**, then **Open Door_2**. It never repeats the name of another custom event in the class. Calls to the original keep calling the original. A copy keeps its name only when no other custom event uses it, such as after you delete the original.
- An event that cannot be renamed, such as **Event Tick**, **Event Begin Play**, a component event or an input event, is left out when the graph already has it. The wires to and from it are dropped, the rest of the selection is still pasted, and a notice such as **Event Tick is already in this graph.** appears for a few seconds. Pasting it into a graph without that event adds it, never greyed out, even when the copied event was a new class's greyed-out starting event.
- A function graph takes no events, custom ones included: pasting into a function leaves every event out with its wires, and a notice such as **Event Open Door is an event, which only the Event Graph holds.** appears.
- You can also [paste into another class](index.md#paste-into-another-graph). An event that class cannot have, such as **Event On Hit** in a Game Instance, is left out, and a notice names it.

## Copy events between classes

Select events in the **Class** window, choose **Copy**, then choose **Paste** in any **Class** window. Only the event node is copied, not the nodes it runs. A custom event is pasted with a free name, such as **Open Door_1**. A native event such as **Event Begin Play** is pasted as that event when the class's own Event Graph does not have it, even if a parent class does, and comes wired to [Call Parent Event](class/call-parent-event.md) like one you add yourself when the parent is another Class. Otherwise, when the class cannot have that event, it is pasted as a custom event named like a duplicate, **Begin Play_1** (then **Begin Play_2**), with the native event's values (such as **Delta Seconds** for **Event Tick**) as its outputs. An event that belongs to a component, such as **On Hit** on a collider, is always pasted this way, as a custom event that belongs to no component (**On Hit_1**), even when the class has that component. See [Select, copy and paste members](classes.md#select-copy-and-paste-members).

## Actor Defaults

For actor classes, **Actor Defaults** in the **Inspector** controls which events reach the class's scripts. It shows while nothing is selected, or with **Prefab Root** selected in **Components**:

| Setting | Description |
| --- | --- |
| Generate Hit Events | Turn off to stop **Event On Hit** for this actor. Physics still simulates. |
| Generate Overlap Events | Turn off to stop the overlap events for this actor. |
| Event Tick | Whether the actor's **Event Tick** runs. Off stops it; the actor's components keep ticking. |
| Tick Interval | Seconds of game time between the actor's **Event Ticks**; 0 ticks every frame. Input events still run every frame. See [Tick Interval](class/event-tick.md#tick-interval). |
| Tick on Pause | Off by default. Keeps the actor's **Event Tick**, input events, Delays, tweens and animations running while the game is paused by [Set Game Paused](class/set-game-paused.md). |
| Begin Play on Load | On by default. Runs **Event Begin Play** when [Load Game](class/load-game.md) makes this actor, before its saved values are put back. Off, the actor comes back with its saved values alone. The same counts for a streamed scene that comes back with [Persistent State](../scenes/streaming.md#keep-a-scene-as-it-was), but not for its first load. Not shown for Scene Layer Actor classes, which no save holds. |

## Notes

- **Event Tick** runs once per frame and passes **Delta Seconds**, the time since the previous tick, which varies with the frame rate.
- A run waiting on a latent node such as [Delay](class/delay.md) does not stop the event from running again: each run goes on by itself, so a Delay in **Event Tick** starts a new wait every frame. To start one wait over instead, use [Retriggerable Delay](class/retriggerable-delay.md).
- Collision events need a [Collider](../components/collider.md); see [Collision](../physics/collision.md).
