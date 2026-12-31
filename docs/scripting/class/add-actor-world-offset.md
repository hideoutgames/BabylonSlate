---
node: transform.addWorldOffset
---

# Add Actor World Offset

Moves an actor along the world's axes by adding an offset to its location.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | Actor Reference |  |
| Offset | Vector3 |  |
| Teleport | Bool | Off, a Kinematic Rigid Body is taken there by the next physics step, and pushes what is in its way. On, it is put there. Off by default. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- Leave **Target** unconnected to use the actor running the graph; the pin shows **Self**.
- The offset is in world units, along the world's axes, even for an attached actor: a parent's rotation and scale do not change where it goes. The actor stays attached. To move along its own axes instead, use [Add Actor Local Offset](add-actor-local-offset.md).
- A value that is not a finite number changes nothing.
- If **Target** is connected to a reference that is empty when the node runs, nothing happens and an error is logged.
- With **Teleport** on, a Kinematic body and those of the actors attached to it push nothing and carry nothing there, however far it is, and the actor is drawn there at once. A Dynamic body is put there either way and keeps its velocity. See [Moving a Kinematic body](../../physics/index.md#moving-a-kinematic-body).
