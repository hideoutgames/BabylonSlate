---
node: physics.moveCharacter
---

# Move Character

Moves an actor by a distance, sliding along solid colliders instead of passing through them.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | Actor Reference | Left unconnected the pin shows **Self** and uses the actor running the graph. |
| Translation | Vector3 |  |
| Offset | Float | Gap kept from surfaces, in world units. Uses 1 unless above 0, and never less than 0.1. It is read only the first time the actor moves. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- **Translation** is the distance to move in this call, in world units. It is not a speed, so multiply a velocity by the frame's delta time first.
- The actor needs a collider; without one it does not move.
- If **Target** is connected to a reference that is empty when the node runs, nothing happens and an error is logged.
