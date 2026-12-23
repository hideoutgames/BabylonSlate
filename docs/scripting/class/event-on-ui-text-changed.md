---
node: flow.event.uiTextChanged
---

# Event On UI Text Changed

Runs when the text in a 2D Text Input control changes.

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Exec |  |
| Text | String | The full text after the change. |

## Notes

- Runs for typing and for changes made by a script, such as **Set Text**.
- Belongs to a **2D Text Input** component. Text display components have their own text-changed event.
- To run it from another script, such as a Scene Layer Script, drag from the actor's **Get** node and choose **Assign On Text Changed** ([React to an actor's events](../scene-scripts.md#react-to-an-actors-events)).
