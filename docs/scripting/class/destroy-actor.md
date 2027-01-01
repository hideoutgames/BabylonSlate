---
node: actor.destroy
---

# Destroy Actor

Removes an actor, and all of its components, from the game.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | Actor Reference | The actor to remove. Left unconnected the pin shows **Self** and removes the actor running the graph. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- The actor is removed after the current update step finishes, not in the middle of it.
- References to the actor that you stored keep pointing at it, but once it is removed and its own [Event On Actor Destroyed](event-on-actor-destroyed.md) has run, [Is Valid](is-valid.md) returns false for them, and nodes given one do nothing and log an error. About once a second, stored references to it become empty.
- Actors attached to it stay in the game without a parent and keep their place, rotation and scale in the world. A parent that is scaled unevenly slants an actor that is turned under it. That slant is lost, and with it the slant of all that is attached to that actor, which keeps its location. The rotation and scale that such an attached actor has in the world can then visibly change too: by 12 degrees in one case. They are still attached while its [Event On Actor Destroyed](event-on-actor-destroyed.md) runs. Destroy them too if they should go with it. One held by a bone, with [Attach to Bone](attach-to-bone.md), is left relative to the destroyed actor's own place instead, not at the bone. In a [Scene Layer](../../scenes/scene-layers.md) the attached actors keep their location, rotation and scale values instead, which then count from the layer, so they can jump.
- Destroying an actor that was already destroyed changes nothing, even if a newer actor has since been given the same id, but logs an error, as any node given a destroyed actor does.
- If **Target** is connected to a reference that is empty when the node runs, nothing happens and an error is logged. Only an unconnected **Target** means the actor running the graph.
