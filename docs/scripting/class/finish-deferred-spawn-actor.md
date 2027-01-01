---
node: actor.finishDeferredSpawn
---

# Finish Deferred Spawn Actor

Puts an actor created by **Spawn Actor Deferred** into the game, running its **Event Begin Play**.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | Actor Reference | The result of [**Spawn Actor Deferred**](spawn-actor-deferred.md). |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Exec |  |
| Out | Actor Reference | The same actor, typed as the Class of what is connected to **Target**, so you reach its variables without a [**Cast to**](cast-to.md). |

## Notes

- The actor appears with the variables, transform and components you set after the deferred spawn, and its **Event Begin Play** runs before execution continues. From [**Event Tick**](event-tick.md) it enters the game once the running Event Ticks are done, still in the same frame, as with [**Spawn Actor**](spawn-actor.md).
- It enters the Scene that is loaded as you finish it, also when that is another one than it was spawned in.
- **Out** is the same actor, or an empty reference when it could not spawn: it was destroyed meanwhile, the streamed scene it belonged to was unloaded, or Play stopped.
- Finish each actor once. Passing an actor that is already in the game logs an error.
- If **Target** is empty when the node runs, nothing happens and an error is logged.
