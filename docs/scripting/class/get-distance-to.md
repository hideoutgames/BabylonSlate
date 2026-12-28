---
node: actor.getDistanceTo
---

# Get Distance to

Returns the distance between the two actors' world locations, or 0 when either is missing.

## Inputs

| Pin | Type |
| --- | --- |
| Target | Actor Reference |
| Other Actor | Actor Reference |

## Outputs

| Pin | Type |
| --- | --- |
| Distance | Float |

## Notes

- Leave **Target** unconnected to use the actor running the graph; the pin shows **Self**.
- Measures between world locations, so attached actors count where they really are.
- For Scene Layer actors, the world location is the place on the layer's canvas [Get Actor World Location](get-actor-world-location.md) returns, so the result is the same on every screen size.
- Returns 0 when either actor is missing.
