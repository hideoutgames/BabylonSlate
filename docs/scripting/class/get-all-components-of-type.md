---
node: component.getAllOfType
---

# Get All Components Of Type

Returns every component of a type across all actors in the game.

## Inputs

| Pin | Type |
| --- | --- |
| Class | ActorComponent Class |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Array of ActorComponent Reference | The components found, typed as the picked Class, or as the Class connected to **Class**. |

## Notes

- Components of types that inherit from the chosen type are included.
- Returns an empty array when no component matches.
- When **Class** is connected and the Class it reads is None as the node runs, the node returns an empty array and reports it as an [empty reference](../pin-types.md#empty-references).
