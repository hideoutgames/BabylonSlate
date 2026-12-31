---
node: transform.addLocalOffset
---

# Add Actor Local Offset

Moves the actor along its own axes, as its rotation turns them; its scale does not stretch the move.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | Actor Reference |  |
| Delta Location | Vector3 |  |
| Teleport | Bool | Off, a Kinematic Rigid Body is taken there by the next physics step, and pushes what is in its way. On, it is put there. Off by default. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- Leave **Target** unconnected to use the actor running the graph; the pin shows **Self**.
- [Add Actor World Offset](add-actor-world-offset.md) moves along the world's axes instead.
- For an attached actor, the move is made relative to its parent.
- A value that is not a finite number changes nothing.
- If **Target** is empty when the node runs, nothing happens and an error is logged.
- With **Teleport** on, a Kinematic body and those of the actors attached to it push nothing and carry nothing there, however far it is, and the actor is drawn there at once. A Dynamic body is put there either way and keeps its velocity. See [Moving a Kinematic body](../../physics/index.md#moving-a-kinematic-body).
