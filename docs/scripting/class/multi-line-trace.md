---
node: physics.multiLineTrace
---

# Multi Line Trace

Casts a ray from a start point to an end point and reports every actor it passes through.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Start | Vector3 |  |
| End | Vector3 |  |
| Channel | CollisionChannel | Limits which colliders count, as on [**Line Trace**](line-trace.md). Defaults to All. |
| Actors To Ignore | Array of Actor Reference | Actors the query passes through. |
| Ignore Self | Boolean | On by default. The query passes through the actor running the graph (in a component's graph, the component's actor), so it can start inside that actor's own colliders. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Exec |  |
| Hits | Array of HitResult | One Hit Result per actor, nearest first. |
| Hit | Boolean | True when **Hits** is not empty. |

## Notes

- Each actor appears once, at the first point the ray reaches it.
- The ray carries on through every actor; at most 64 actors are reported.
- With **Ignore Self** off, a query that starts inside the calling actor's own collider hits that actor first. In a graph that does not run on an actor, such as a Scene Layer or Game Instance graph, **Ignore Self** changes nothing.
