---
node: transform.setScale
---

# Set Actor Scale

Sets the scale of an actor on each axis.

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
- For an attached actor, the scale is relative to its parent; [Set Actor World Scale](set-actor-world-scale.md) sets it in the world instead.
- A scale of 1 on an axis keeps the original size.
- At a scale of 0 on any axis, or closer to 0 than 0.0001, the actor's colliders are off until it grows again.
- A value that is not a finite number changes nothing.
- If **Target** is connected to a reference that is empty when the node runs, nothing happens and an error is logged.
