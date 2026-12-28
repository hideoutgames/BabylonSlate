---
node: physics.shapeSweep
---

# Sphere Shape Sweep

Sweeps a sphere from a start point to an end point and reports the first hit.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Start | Vector3 |  |
| End | Vector3 |  |
| Radius | Float | Defaults to 50 (50 cm). |
| Channel | CollisionChannel | Limits which colliders the sphere can hit, as on [**Line Trace**](line-trace.md). Defaults to All. |
| Actors to Ignore | Array of Actor Reference | Actors the sphere passes through. |
| Ignore Self | Bool | On by default. The sphere passes through the actor running the graph (in a component's graph, the component's actor), so it can start inside that actor's own colliders. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Exec |  |
| Hit Result | HitResult | All results in one structure. Use **Break Hit Result** to read its fields. |
| Hit | Bool |  |
| Location | Vector3 | The point on the surface that was hit. |
| Normal | Vector3 |  |
| Distance | Float | How far the centre of the sphere travelled before the hit, in world units. |
| Actor | Actor Reference | The actor that was hit, or an empty reference on a miss. |

## Notes

- **Radius** is in world units. **Compiler Results** shows an error when 0 or less is typed on the pin. A wired value is at least 0.001, and a negative one counts as its length.
- A sphere that already overlaps something at **Start** hits with a Distance of 0.
- A miss reports the same empty values as [**Line Trace**](line-trace.md).
- With **Ignore Self** off, a sweep that starts inside the calling actor's own collider hits that actor first. In a graph that does not run on an actor, such as a Scene Layer or Game Instance graph, **Ignore Self** changes nothing.
- In a [Scene Layer](../../scenes/scene-layers.md#canvas-and-anchors), bodies are where their actors are drawn. [Get Actor Location](get-actor-location.md) reads the canvas place of an actor directly on the layer instead, so a sweep started from it may be away from the actor's body. [Canvas to Drawn Location](canvas-to-drawn-location.md) turns it into the place its body is drawn at. The world locations of its child actors and components are where they are drawn.
