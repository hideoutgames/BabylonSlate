# Scene Scripts

A Scene and a Scene Layer can each carry a script of their own: the **Scene Script** and the **Scene Layer Script**. They work like an Object [Class](classes.md) graph, with events, functions and variables, but they have no Prefab or components and no asset of their own. They belong to the Scene or Scene Layer and are saved with it, and you cannot create them anywhere else.

## Open a script

1. Open the Scene or Scene Layer.
2. In the toolbar, set **Scene Mode** to **Script**. A Scene offers **Design**, **Landscape**, **Foliage**, **Script** and **Timeline**; a Scene Layer offers **Design**, **Script** and **Timeline**.
3. Script mode shows the **Event Graph**, the **Script** panel with its variables, functions and events, the **Inspector** and **Compiler Results**. **Design** returns to the viewport.

A new script starts with [Event Begin Play](class/event-begin-play.md) and [Event Tick](class/event-tick.md). Add **Event Destroyed** ([Event On Actor Destroyed](class/event-on-actor-destroyed.md)) from the **Script** panel's events to clean up, and [Event Physics Tick](class/event-physics-tick.md) for forces that run with each physics step. A Scene Layer Script can also add [Event On Scalability Changed](class/event-on-scalability-changed.md), for example to adapt the layer when the player lowers the quality.

## When the script runs

| Script | Runs |
| --- | --- |
| Scene Script | Once per loaded copy of the Scene: the Scene Play starts in or changes to, and each copy a [Scene Streaming](../scenes/streaming.md) actor loads. |
| Scene Layer Script | Once per copy of the layer. Two copies of the same layer each run their own script with their own variables. |

- **Begin Play** runs when the Scene or layer has finished loading, so its actors exist. It runs before those actors' own Begin Play.
- **Tick** runs every frame while the Scene or layer is running. It pauses with the game.
- **Destroyed** runs when the Scene unloads (Change Scene, or a streamed Scene unloading) or when the layer is removed. A layer that belongs to a Scene is removed with it.
- Self is the Scene, or the Scene Layer copy. [Get Self](class/get-self.md) returns it, so a Scene Layer Script can close its layer with [Remove Scene Layer](class/remove-scene-layer.md) or pass itself to the Scene Layer camera nodes, and its physics queries see only its layer.

## Reach your actors

Add Node lists, under **Scene Actors**, one Get node for each actor the Scene or layer places and one for each component on those actors:

| Node | Returns |
| --- | --- |
| [Get Scene Actor](class/get-scene-actor.md) | The actor, titled with its name: **Get Player Start**. |
| [Get Scene Actor Component](class/get-scene-actor-component.md) | A component of that actor, titled with both names: **Get Point Light (Lamp)**. |

They always return this copy's own actor, never one with the same name in another Scene or layer copy. Renaming an actor or component renames the nodes. If you delete the actor or component, the node shows an error until you remove it.

The **Script** panel also lists the actors under **Variables**, in a **Scene Actors** folder that starts collapsed. Each row is a read-only reference to one actor, typed as its class, in Outliner order; it follows the Scene or layer as you add, rename, remove or reorder actors, even before you save. Drag a row onto the graph, or choose **Get** from its menu, to add its **Get Scene Actor** node; dropped on an object input it connects to, the node is added wired to that input, as a variable's Get is ([Get and set values](variables.md#get-and-set-values)). The rows are not variables: you cannot rename, delete, retype or set them, and a variable of your own can share an actor's name. The folder is hidden while the Scene or layer places no actors.

Under **Scene Timeline Clips**, [Get Scene Timeline Clip](class/get-scene-timeline-clip.md) returns one of the document's [Timeline Clips](../scenes/timeline.md), titled with its name: **Get Intro Timeline Clip**. Connect it to **Play Timeline Clip**, **Stop Timeline Clip** and the other [Timeline Clip nodes](../scenes/timeline.md#control-a-clip-from-a-script), or bind its [events](../scenes/timeline.md#bind-to-a-clips-events).

In a Scene Layer Script, [Set Actor Z-Order](class/set-actor-z-order.md) with a **Get Scene Actor** node on **Actor** moves that actor in front of or behind the others, and [Set Scene Layer Z-Order](class/set-scene-layer-z-order.md) with **Self** on **Layer** moves this copy of the layer above or below the other layers ([Z-Order](../scenes/scene-layers.md#z-order)).

## React to an actor's events

A button's click or a slider's change is an event of the placed actor. To run part of the script when it happens:

1. Add the actor's node, such as **Get Volume Slider**, and drag from its output pin.
2. Search for the event and choose **Assign On Value Changed**. It adds a [Bind Event](class/bind-event-to-event-dispatcher.md) node and a custom event with the new value, wired together.
3. Connect **Event Begin Play** to the Bind node, so it listens from the start.

The same reference has the component's functions and variables, such as **Set Value**, so you need no second node for them. Drag from the actor, not from its component: **Get 2D Slider (Volume Slider)** has the functions and variables, but not the events. This works for a [default actor](../scenes/actors.md#default-actors), as **Place Actors** makes them. A Class of your own handles its components' events in its own graph.

## Debug the script

Breakpoints, **Watch Pin**, **Add Watch** and the highlight of a running graph work as they do in a Class ([Debugging](../debugging/index.md#breakpoints)); **Debug Instance** lists the loaded copies of the Scene or layer. **Breakpoints** and **Watches** are in the **Windows** menu of Script mode. While a Simulation runs, **Scene Mode** switches between the view and **Script** only; a breakpoint that stops in the script opens it for you, and the view goes on when you switch back and choose **Resume**.

## Reach a Scene Layer Script from another graph

Another graph reaches a Scene Layer Script's variables and functions through a reference to that layer:

1. Add [Create Scene Layer](class/create-scene-layer.md) and pick the Scene Layer in **Asset**.
2. Drag from its **Layer** output. **Add Node** lists the script's variables under **Class Variables** (Get and Set) and its functions under **Class Functions** (Call), with **Layer** connected to their **Target**.

They act on that copy of the layer. The pin menu names the reference after the layer, such as **Object Reference (Hud)**. Unsaved changes to an open layer's script show at once; a closed layer shows the variables and functions it had when it was last saved. A Scene Script cannot be reached this way.

## Related

- [Scene](../assets/scene.md)
- [Scene Layers](../scenes/scene-layers.md)
- [Classes](classes.md)
- [Events](events.md)
