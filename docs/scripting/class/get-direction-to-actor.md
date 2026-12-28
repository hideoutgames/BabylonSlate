---
node: actor.getDirectionTo
---

# Get Direction to Actor

Returns the one-unit direction from one actor's world location toward another's.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Target | Actor Reference | Left unconnected the pin shows **Self** and uses the actor running the graph. |
| Other Actor | Actor Reference | The actor to point at. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Direction | Vector3 | A vector of length 1 from **Target** toward **Other Actor**. |

## Notes

- Measures between world locations, so attached actors count where they really are.
- For Scene Layer actors, the world location is the place on the layer's canvas [Get Actor World Location](get-actor-world-location.md) returns, so the result is the same on every screen size.
- Returns 0 on every axis when either actor is missing or destroyed, or when both are at the same location.
- [Get Distance to](get-distance-to.md) gives the distance between the same two locations.
