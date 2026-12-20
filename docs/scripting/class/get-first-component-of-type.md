---
node: component.getFirstOfType
---

# Get First Component of Type

Returns the first component of a type found on any actor in the game.

## Inputs

| Pin | Type |
| --- | --- |
| Class | ActorComponent Class |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | ActorComponent Reference | The component found, typed as the picked Class, or as the Class connected to **Class**. |

## Notes

- Components of types that inherit from the chosen type are included.
- Returns an empty reference when no component matches.
- When **Class** is connected and the Class it reads is None as the node runs, the node returns an empty reference and reports it as an [empty reference](../pin-types.md#empty-references).
