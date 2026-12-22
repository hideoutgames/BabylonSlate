---
node: actor.getAllOfClass
---

# Get All Actors of Class

Returns every actor in the game that is an instance of a Class.

## Inputs

| Pin | Type |
| --- | --- |
| Class | Actor Class |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Array of Actor Reference | The actors found, typed as the picked Class, or as the Class connected to **Class**. |

## Notes

- Actors of Classes that inherit from the chosen Class are included.
- An actor whose Scene is still loading is not in the game yet: it is left out until the Scene has loaded and its **Event Begin Play** runs. See [Scene Streaming](../../scenes/streaming.md#things-to-know).
- Returns an empty array when the Class is empty or no actor matches.
- When **Class** is connected and the Class it reads is None as the node runs, the node returns an empty array and reports it as an [empty reference](../pin-types.md#empty-references).
