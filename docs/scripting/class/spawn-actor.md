---
node: actor.spawn
---

# Spawn Actor

Creates a new actor from a Class, runs its **Event Begin Play** and returns a reference to it.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Class | Actor Class | The Class to spawn. Required: with none chosen, **Compiler Results** shows an error. A wired Class that is None when the node runs spawns nothing, leaves **Out** None and is reported once in the **Output Log**. |
| Transform | Transform | Where the new actor appears. When not connected, it appears at the origin with no rotation and a scale of 1. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Exec |  |
| Out | Actor Reference | The new actor, typed as the picked Class, or as the Class connected to **Class**. |

## Settings

| Setting | Description |
| --- | --- |
| Preload Class | On by default: the Class picked on **Class** is **Hard (Load With Owner)** and loads together with the Scene, Scene Layer or Class whose graph holds the node, as every pin's picked value does, so the first spawn does not pause the game. Off, the Class is **Soft (Load on Demand)**: it ships with the game and loads only when the node first runs. |

## Notes

- When the Class is already loaded, the actor is created at once and execution continues in the same frame. With **Preload Class** on and a Class picked on **Class**, it is already loaded when the node runs. Each actor holds its Class while it exists; spawning a loaded Class again does not load it again. Otherwise load it ahead of time with [**Load Class (Async)**](load-class-async.md), or keep a hard reference to it.
- Otherwise the Class and its resources load at High priority and game simulation (ticks, physics, timers and tweens) pauses until the actor can be created, like [**Load Class (Blocking)**](load-class-blocking.md). Loading and rendering preparation continue, so no game time passes before the actor exists.
- An actor spawned from [**Event Tick**](event-tick.md) enters the game once the running Event Ticks are done, still in the same frame, and its **Event Begin Play** runs then. Its variables, transform and components can be set at once. What you tell it to do before that, such as a [custom event](call-custom-event.md), a function, [**Add Impulse**](add-impulse.md), [**Move To**](move-to.md) or a component's Play, a 2D control's Set Value, Set Focus or a 2D Painter's drawing, it does right after its Begin Play, in the order you told it, or not at all if it is destroyed first. The outputs of such a function are empty: read them in a later frame. The **Output Log** reports this for a function of a Class, not for a component's own functions.
- With a wire connected to **Class**, the Class the wire gives is only known when the node runs; a Class still picked on the pin loads with the owner while **Preload Class** is on. Turn it off for a Class the graph rarely spawns, so it does not add to the loading time of the Scene or Class.
- **Expose on Spawn**: with a Class picked on **Class**, the node shows an input for each variable of that Class, and of the Classes it inherits from, that has **Expose on Spawn** on, parents first. Each input starts at the variable's default. A value you set or connect is given to the new actor when it is created, before its **Event Begin Play** runs (an Actor Class has no construction event before Begin Play, so Begin Play is the first graph that sees it); an input you leave alone keeps the Class default. A Class connected to **Class** shows none. In [code](../code.md), `Engine.Actor.spawnActor` has no exposed inputs.
- A Class that inherits from **Scene Layer Actor** spawns into the Scene Layer the graph runs in: from the layer's own script, or from an actor or component in the layer. It is drawn, laid out and picked with the layer's other actors, and removed with the layer. Anywhere else nothing spawns, a warning is logged and **Out** is empty.
- It waits like a latent node, so it cannot be used in a **Pure** function, but it is drawn as an ordinary call because it usually finishes at once.
- From a graph in a [streamed Scene](../../scenes/streaming.md), **Transform** is relative to the Scene Streaming actor, the space [Get Actor Location](get-actor-location.md) reads for that Scene's actors, so the location of an actor there spawns the new actor on it. Not connected, the actor appears at the Scene Streaming actor. It belongs to the streamed Scene and is removed when it unloads.
- The Class's [Root Scale](../../scenes/prefabs.md#root-scale) applies to the new actor's components; the **Transform** scale is the actor's own and multiplies on top.
- To set the actor up before its **Event Begin Play** runs, use [**Spawn Actor Deferred**](spawn-actor-deferred.md).
- With the plain **Actor** Class it creates an empty actor: no components and no graph, only a place. Give it what it needs with [**Add Component**](add-component.md).
- Returns an empty reference if the actor cannot be created, for example when **Class** is empty.
