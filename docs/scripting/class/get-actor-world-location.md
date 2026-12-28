---
node: transform.getWorldLocation
---

# Get Actor World Location

Returns where an actor is in the world, through every parent it is attached to.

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
- For an attached actor, the location combines every parent's location, rotation and scale. [Get Actor Location](get-actor-location.md) returns it relative to the parent instead. For an actor with no parent, the two are the same.
- For a Scene Layer actor that sits directly on its layer, this is its place on the layer's canvas, as [Get Actor Location](get-actor-location.md) returns, not where its anchors draw it. [Canvas to Drawn Location](canvas-to-drawn-location.md) turns it into the drawn place, where its body, its components and its child actors are. The world location of a child actor is where it is drawn.
- Returns zero, and logs an error, when the reference is empty.
