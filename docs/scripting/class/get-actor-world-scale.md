---
node: transform.getWorldScale
---

# Get Actor World Scale

Returns an actor's size in the world on each axis, through every parent it is attached to.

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
- For an attached actor, the scale multiplies every parent's scale. [Get Actor Scale](get-actor-scale.md) returns it relative to the parent instead. For an actor with no parent, the two are the same.
- When a parent is scaled differently on each axis and the actor is turned against it, the actor is skewed in the world, which no scale on three axes describes. The node then returns the closest scale, so setting it back with [Set Actor World Scale](set-actor-world-scale.md) does not give the same shape.
- Returns 1 on every axis, and logs an error, when the reference is empty.
