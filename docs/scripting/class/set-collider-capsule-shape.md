---
node: physics.setColliderCapsuleShape
---

# Set Collider Capsule Shape

Makes a Collider component an upright capsule of the radius and height you give.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | ColliderComponent Reference | The Collider component to change. |
| Radius | Float | Defaults to 25. |
| Half Height | Float | Half the length of the capsule's straight middle, without its rounded ends. Defaults to 50; 0 makes a sphere. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- The shape and size replace the Collider's own, as editing its **Shape** rows in the Inspector does, and its actor's body takes them at once.
- Sizes are in units (1 m is 100 units), at least 0.001; a negative size counts as its length.
- In a 2D world the Collider becomes a 2D capsule.
- A **Target** that is not a Collider component changes nothing: Play warns once for each node and actor, naming the actor, in the **Output Log** and the **Preview Session Report**.
