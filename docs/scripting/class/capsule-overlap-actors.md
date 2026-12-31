---
node: physics.capsuleOverlap
---

# Capsule Overlap Actors

Returns the actors whose colliders overlap a capsule at a given point.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Center | Vector3 |  |
| Radius | Float | Defaults to 50 (50 cm). |
| Half Height | Float | Half the length of the capsule's straight part, along its up axis. Defaults to 50. |
| Orientation | Rotator | Turns the shape. Defaults to no turn. |
| Channel | CollisionChannel | Limits which colliders count, as on [**Line Trace**](line-trace.md). Defaults to All. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |
| Actors | Array of Actor Reference |
| Count | Int |

## Notes

- **Radius** is in world units. **Compiler Results** shows an error when 0 or less is typed on the pin. A wired value is at least 0.001, and a negative one counts as its length. So does **Half Height**, which may be 0.
- Each overlapping actor is listed once in **Actors**, in no particular order, and **Count** is the number of actors returned, at most 64. The actor running the graph is listed too when its own collider overlaps the capsule.
- In a [Scene Layer](../../scenes/scene-layers.md#canvas-and-anchors), bodies are where their actors are drawn. [Get Actor Location](get-actor-location.md) reads the canvas place of an actor directly on the layer instead, so an overlap placed at it may be away from the actor's body. [Canvas to Drawn Location](canvas-to-drawn-location.md) turns it into the place its body is drawn at. The world locations of its child actors and components are where they are drawn.
