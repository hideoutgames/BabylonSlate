---
node: physics.boxOverlap
---

# Box Overlap Actors

Returns the actors whose colliders overlap a box at a given point.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Center | Vector3 |  |
| Half Size | Vector3 | Half the box's size along each axis, in world units. Defaults to 50 (a 1 m box). |
| Orientation | Rotator | Turns the shape. Defaults to no turn. |
| Channel | CollisionChannel | Limits which colliders count, as on [**Line Trace**](line-trace.md). Defaults to All. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |
| Actors | Array of Actor Reference |
| Count | Int |

## Notes

- A side of **Half Size** is at least 0.001, so 0 makes a flat box, and a negative one counts as its length.
- Each overlapping actor is listed once in **Actors**, in no particular order, and **Count** is the number of actors returned, at most 64. The actor running the graph is listed too when its own collider overlaps the box.
- In a [Scene Layer](../../scenes/scene-layers.md#canvas-and-anchors), bodies are where their actors are drawn. [Get Actor Location](get-actor-location.md) reads the canvas place of an actor directly on the layer instead, so an overlap placed at it may be away from the actor's body. [Canvas to Drawn Location](canvas-to-drawn-location.md) turns it into the place its body is drawn at. The world locations of its child actors and components are where they are drawn.
