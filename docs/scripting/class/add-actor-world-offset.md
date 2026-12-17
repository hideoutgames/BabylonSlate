---
node: transform.addWorldOffset
---

# Add Actor World Offset

Moves an actor along the world's axes by adding an offset to its location.

## Inputs

| Pin | Type |
| --- | --- |
| In | Exec |
| Target | Actor Reference |
| Offset | Vector3 |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- Leave **Target** unconnected to use the actor running the graph; the pin shows **Self**.
- The offset is in world units, along the world's axes, even for an attached actor: a parent's rotation and scale do not change where it goes. The actor stays attached. To move along its own axes instead, use [Add Actor Local Offset](add-actor-local-offset.md).
- A value that is not a finite number changes nothing.
- If **Target** is connected to a reference that is empty when the node runs, nothing happens and an error is logged.
