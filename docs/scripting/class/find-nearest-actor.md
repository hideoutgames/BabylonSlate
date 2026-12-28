---
node: actor.findNearest
---

# Find Nearest Actor

Returns the actor of a list that is nearest a location, and its distance.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Origin | Vector3 | The world location to measure from. |
| Actors | Array of Actor Reference | The actors to choose from. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Actor | Actor Reference | The nearest actor, or an empty reference when **Actors** holds none. |
| Distance | Float | Its distance from **Origin**, or 0 when there is none. |

## Notes

- Measures to each actor's world location, so attached actors count where they really are.
- For Scene Layer actors, the world location is the place on the layer's canvas [Get Actor World Location](get-actor-world-location.md) returns, so the result is the same on every screen size.
- Empty references and destroyed actors in **Actors** are skipped.
- When two actors are equally near, the first in **Actors** is returned.
- Use [Get All Actors of Class](get-all-actors-of-class.md) or [Get All Actors With Tag](get-all-actors-with-tag.md) to make the list.
