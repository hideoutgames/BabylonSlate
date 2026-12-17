---
node: transform.setWorldLocation
---

# Set Actor World Location

Moves an actor to a location in the world, even when it is attached to a parent.

## Inputs

| Pin | Type |
| --- | --- |
| In | Exec |
| Target | Actor Reference |
| Location | Vector3 |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- Leave **Target** unconnected to use the actor running the graph; the pin shows **Self**.
- An attached actor stays attached: the node writes the location relative to its parent that puts it there, and it moves with the parent from then on. [Set Actor Location](set-actor-location.md) sets the location relative to the parent instead.
- A value that is not a finite number changes nothing, and so does a parent scaled to 0 on an axis.
- If **Target** is connected to a reference that is empty when the node runs, nothing happens and an error is logged.
