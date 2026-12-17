---
node: transform.setWorldRotation
---

# Set Actor World Rotation

Turns an actor to face a rotation in the world, even when it is attached to a parent.

## Inputs

| Pin | Type |
| --- | --- |
| In | Exec |
| Target | Actor Reference |
| Rotation | Rotator |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- Leave **Target** unconnected to use the actor running the graph; the pin shows **Self**.
- Replaces the whole rotation. An attached actor stays attached: the node writes the rotation relative to its parent that gives this world rotation, and it turns with the parent from then on. [Set Actor Rotation](set-actor-rotation.md) sets the rotation relative to the parent instead.
- A value that is not a finite number changes nothing.
- If **Target** is connected to a reference that is empty when the node runs, nothing happens and an error is logged.
