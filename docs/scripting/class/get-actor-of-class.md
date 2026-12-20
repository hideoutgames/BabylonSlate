---
node: actor.getOfClass
---

# Get Actor Of Class

Returns one actor of a Class, or an empty reference when none exists.

## Inputs

| Pin | Type |
| --- | --- |
| Class | Actor Class |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Actor Reference | The actor found, typed as the picked Class, or as the Class connected to **Class**. |

## Notes

- Actors of Classes that inherit from the chosen Class are included.
- If several actors match, the first one found is returned. Use [**Get All Actors Of Class**](get-all-actors-of-class.md) to get them all.
- When **Class** is connected and the Class it reads is None as the node runs, the node returns an empty reference and reports it as an [empty reference](../pin-types.md#empty-references).
