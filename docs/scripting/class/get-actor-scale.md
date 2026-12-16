---
node: transform.getScale
---

# Get Actor Scale

Returns an actor's scale on each axis as a vector.

## Inputs

| Pin | Type |
| --- | --- |
| Target | Actor Reference |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Vector3 |

## Notes

- Leave **Target** unconnected to use the actor running the graph; the pin shows **Self**.
- A scale of 1 on every axis is the actor's original size. A Class's or Prefab's [Root Scale](../../scenes/prefabs.md#root-scale) is part of its components, not of the actor's scale, so it is not included.
- Returns 1 on every axis, and logs an error, when the reference is empty.
