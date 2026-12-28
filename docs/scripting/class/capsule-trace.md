---
node: physics.capsuleTrace
---

# Capsule Trace

Sweeps a capsule from a start point to an end point and reports the first hit.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Start | Vector3 |  |
| End | Vector3 |  |
| Radius | Float | Defaults to 50 (50 cm). |
| Half Height | Float | Half the length of the capsule's straight part, along its up axis. Defaults to 50. |
| Orientation | Rotator | Turns the shape. Defaults to no turn. |
| Channel | CollisionChannel | Limits which colliders count, as on [**Line Trace**](line-trace.md). Defaults to All. |
| Actors to Ignore | Array of Actor Reference | Actors the query passes through. |
| Ignore Self | Bool | On by default. The query passes through the actor running the graph (in a component's graph, the component's actor), so it can start inside that actor's own colliders. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Exec |  |
| Hit Result | HitResult | All results in one structure. Use **Break Hit Result** to read its fields. |
| Hit | Bool |  |
| Location | Vector3 | The point on the surface that was hit. |
| Normal | Vector3 |  |
| Distance | Float | How far the shape's centre travelled before the hit, in world units. |
| Actor | Actor Reference | The actor that was hit, or an empty reference on a miss. |

## Notes

- **Radius** is in world units. **Compiler Results** shows an error when 0 or less is typed on the pin. A wired value is at least 0.001, and a negative one counts as its length. So does **Half Height**, which may be 0.
- The capsule stands upright unless **Orientation** turns it, and keeps that turn for the whole sweep.
- A capsule that already overlaps something at **Start** hits with a Distance of 0.
- With **Ignore Self** off, a query that starts inside the calling actor's own collider hits that actor first. In a graph that does not run on an actor, such as a Scene Layer or Game Instance graph, **Ignore Self** changes nothing.
- In a [Scene Layer](../../scenes/scene-layers.md#canvas-and-anchors), bodies are where their actors are drawn. [Get Actor Location](get-actor-location.md) reads the canvas place of an actor directly on the layer instead, so a trace started from it may be away from the actor's body. [Canvas to Drawn Location](canvas-to-drawn-location.md) turns it into the place its body is drawn at. The world locations of its child actors and components are where they are drawn.
