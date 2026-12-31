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
- The actor needs a [Rigid Body](../../components/rigid-body.md) and a solid [Collider](../../components/collider.md), or another component that gives it a body. With a Collider alone it does not move. A Kinematic Rigid Body suits it best: a Dynamic one also falls by its own gravity.
- In a 3D scene the actor moves as an upright capsule with a radius of 40 and a height of 180 units around its origin, whatever its Collider's shape and size: a smaller actor stops short of a wall, and a wider one ends up inside it. In a 2D scene it moves as its own Collider. For a character of another size, use [Movement](../../components/movement.md).
- If **Target** is connected to a reference that is empty when the node runs, nothing happens and an error is logged.
