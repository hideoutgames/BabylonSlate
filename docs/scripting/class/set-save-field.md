---
node: saveGame.setField
---

# Set Save Field

Sets the value of a Save Game field in memory, chosen by its permanent field ID.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Exec | Exec |  |
| Field ID | String | The field's permanent ID, which stays the same when the field is renamed. |
| Value | Any |  |

## Outputs

| Pin | Type |
| --- | --- |
| Then | Exec |

## Notes

- The value is checked against the field's type. A value the field cannot hold keeps the field as it was and reports an error at this node; the graph carries on.
- An unknown **Field ID** reports an error and ends the event, so the nodes after this one do not run.
- It reaches storage with the next [**Save Game**](save-game.md) that runs after it.
- Each field of the default Save Game also appears in **Add Node** as its own Set Save node with a typed pin.
- In [Code](../code.md#save-games-in-code), `Engine.SaveGame.setSaveField` takes the field's name.
