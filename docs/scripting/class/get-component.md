---
node: component.get
---

# Get Component

Returns the component of a given type on one actor.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Target | Actor Reference | The actor to search. Left unconnected the pin shows **Self** and searches the actor running the graph. |
| Class | ActorComponent Class |  |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | ActorComponent Reference | The component found, typed as the picked Class, or as the Class connected to **Class**. |

## Notes

- A component of a derived type matches too, as in [**Get First Component of Type**](get-first-component-of-type.md).
- If the actor has several, the first is returned. Returns an empty reference when it has none, or when **Target** is connected to a reference that is empty, which also logs an error.
- When **Class** is connected and the Class it reads is None as the node runs, the node returns an empty reference and reports it as an [empty reference](../pin-types.md#empty-references).
