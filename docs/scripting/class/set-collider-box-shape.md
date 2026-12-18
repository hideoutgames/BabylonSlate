---
node: physics.setColliderBoxShape
---

# Set Collider Box Shape

Makes a Collider component a box of the size you give.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | ColliderComponent Reference | The Collider component to change. |
| Half Extents | Vector3 | Half the box's size along each of its axes. Defaults to 50 on each, a 1 m box. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- The shape and size replace the Collider's own, as editing its **Shape** rows in the Inspector does, and its actor's body takes them at once.
- Sizes are in units (1 m is 100 units), at least 0.001; a negative size counts as its length.
- In a 2D world the Collider becomes a 2D box, and **Z** is ignored.
- A **Target** that is not a Collider component changes nothing: Play warns once for each node and actor, naming the actor, in the **Output Log** and the **Preview Session Report**.
