---
node: actor.deferredSpawn
---

# Spawn Actor Deferred (Async)

Creates a new actor from a Class without starting it, so you can set it up before its **Event Begin Play** runs. The game keeps running while the Class loads.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Class ID | Actor Class |  |
| Transform | Transform | Where the new actor appears. When not connected, it appears at the origin with no rotation and a scale of 1. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Exec |  |
| Out | Actor Reference | The new actor, typed as the picked Class, or as the Class connected to **Class ID**. |

## Notes

- The actor is not in the game yet: it is not drawn, does not tick, collide or appear in **Get All Actors Of Class**, and its Class's events and functions do not run.
- Before it starts, you can set its variables, its location, rotation and scale, and the properties of its components, and add components to it. **Out** is typed as the picked Class, so you reach the variables of its Class without a [**Cast To**](cast-to.md).
- Connect **Out** to [**Finish Deferred Spawn Actor**](finish-deferred-spawn-actor.md) to put the actor in the game. Its **Event Begin Play** then sees everything you set.
- An actor that never finishes stays out of the game. [**Destroy Actor**](destroy-actor.md) on it cancels the spawn.
- Latent: execution waits while the Class and its resources load, then continues. The rest of the game keeps running meanwhile.
- To pause the game until the actor exists instead, use [**Spawn Actor Deferred (Blocking)**](spawn-actor-deferred-blocking.md).
- Returns an empty reference if the actor cannot be created, for example when **Class ID** is empty.
