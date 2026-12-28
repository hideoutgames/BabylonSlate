---
node: transform.setWorldScale
---

# Set Actor World Scale

Sets an actor's size in the world on each axis, even when it is attached to a parent.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | Actor Reference |  |
| Scale | Vector3 | Defaults to 1 on every axis, the original size. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- Leave **Target** unconnected to use the actor running the graph; the pin shows **Self**.
- An attached actor stays attached: the node writes the scale relative to its parent that gives this world scale, and it grows and shrinks with the parent from then on. [Set Actor Scale](set-actor-scale.md) sets the scale relative to the parent instead.
- When a parent is scaled differently on each axis and the actor is turned against it, the result is the closest scale the actor can take; see [Get Actor World Scale](get-actor-world-scale.md).
- A value that is not a finite number changes nothing, and so does a parent scaled to 0 on an axis.
- If **Target** is connected to a reference that is empty when the node runs, nothing happens and an error is logged.
