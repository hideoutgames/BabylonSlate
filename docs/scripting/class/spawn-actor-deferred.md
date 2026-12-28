---
node: actor.deferredSpawn
---

# Spawn Actor Deferred

Creates a new actor from a Class without starting it, so you can set it up before its **Event Begin Play** runs.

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

## Notes

- The actor is not in the game yet: it is not drawn, does not tick, collide or appear in **Get All Actors of Class**, and its Class's events and functions do not run.
- Before it starts, you can set its variables, its location, rotation and scale, and the properties of its components, and add components to it. **Out** is typed as the picked Class, so you reach the variables of its Class without a [**Cast to**](cast-to.md).
- Connect **Out** to [**Finish Deferred Spawn Actor**](finish-deferred-spawn-actor.md) to put the actor in the game. Its **Event Begin Play** then sees everything you set.
- **Expose on Spawn** variables of the picked Class show as inputs, as on [**Spawn Actor**](spawn-actor.md). Their values are set when the actor is created, so anything you set afterwards replaces them.
- An actor that never finishes stays out of the game. [**Destroy Actor**](destroy-actor.md) on it cancels the spawn.
- A Class picked on **Class** loads with the Scene, Scene Layer or Class whose graph holds the node, as every pin's picked value does. When the Class is already loaded, the actor is created in the same frame. Otherwise (a Class connected to **Class** that has not loaded) the Class loads at High priority and game simulation pauses until it can be created, like [**Load Class (Blocking)**](load-class-blocking.md).
- From a graph in a [streamed Scene](../../scenes/streaming.md), **Transform** is relative to the Scene Streaming actor, the space [Get Actor Location](get-actor-location.md) reads for that Scene's actors, so the location of an actor there creates the new actor on it. Not connected, the actor appears at the Scene Streaming actor. It belongs to the streamed Scene and is removed when it unloads.
- A Class that inherits from **Scene Layer Actor** is created in the Scene Layer the graph runs in, as with **Spawn Actor**.
- It waits like a latent node, so it cannot be used in a **Pure** function, but it is drawn as an ordinary call.
- With the plain **Actor** Class it creates an empty actor: no components and no graph, only a place. Give it what it needs with [**Add Component**](add-component.md).
- Returns an empty reference if the actor cannot be created, for example when **Class** is empty.
