---
node: physics.lineTrace
---

# Line Trace

Casts a ray from a start point to an end point and reports the first thing it hits.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Start | Vector3 |  |
| End | Vector3 |  |
| Channel | CollisionChannel | Limits what the trace can hit: All, Static, Dynamic, Character, Solid (ignores triggers) or Triggers (only triggers). Defaults to All. |
| Draw Debug | Bool | Off by default. Turn it on to draw the trace for one frame, red for a miss and green for a hit. |
| Actors to Ignore | Array of Actor Reference | Actors whose colliders are skipped, so they cannot block the trace. |
| Ignore Self | Bool | On by default. The trace passes through the actor running the graph (in a component's graph, the component's actor), so it can start inside that actor's own colliders. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Exec |  |
| Hit Result | HitResult | All results in one structure. Use **Break Hit Result** to read its fields. |
| Hit | Bool |  |
| Location | Vector3 |  |
| Normal | Vector3 |  |
| Distance | Float | Distance along the trace from **Start** to the hit point, in world units. |
| Actor | Actor Reference | The actor that was hit, or an empty reference on a miss. |

## Notes

- A miss reports Hit as false, zero for Location, Normal and Distance, and an empty Actor.
- A trace that starts inside a collider hits it at once: Location is **Start**, Distance is 0 and Normal points back along the trace. A trace whose **Start** and **End** are the same point has no direction and hits nothing; use [**Sphere Overlap Actors**](sphere-overlap-actors.md) to ask what is at a point.
- With **Ignore Self** off, a trace that starts inside the calling actor's own collider hits that actor first. In a graph that does not run on an actor, such as a Scene Layer or Game Instance graph, **Ignore Self** changes nothing.
- From [**Event Begin Play**](event-begin-play.md) the trace already finds every collider placed in the scene.
- Debug lines are not drawn in release exports.
- In a [Scene Layer](../../scenes/scene-layers.md#canvas-and-anchors), bodies are where their actors are drawn. [Get Actor Location](get-actor-location.md) reads the canvas place of an actor directly on the layer instead, so a trace started from it may be away from the actor's body. [Canvas to Drawn Location](canvas-to-drawn-location.md) turns it into the place its body is drawn at. The world locations of its child actors and components are where they are drawn.
