---
node: actor.getOfClass
---

# Get Actor of Class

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
- If several actors match, the first one found is returned. Use [**Get All Actors of Class**](get-all-actors-of-class.md) to get them all.
- An actor whose Scene is still loading is not in the game yet: it is left out until the Scene has loaded and its **Event Begin Play** runs. See [Scene Streaming](../../scenes/streaming.md#things-to-know).
- When **Class** is connected and the Class it reads is None as the node runs, the node returns an empty reference and reports it as an [empty reference](../pin-types.md#empty-references).
