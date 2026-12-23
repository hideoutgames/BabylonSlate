---
node: flow.event.uiSelectionChanged
---

# Event On Selection Changed

Runs when the selected option of a 2D Dropdown changes.

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Exec |  |
| Index | Int | Position of the chosen option, starting at 0. It is -1 when nothing is selected. |
| Value | String | Text of the chosen option. It is empty when nothing is selected. |

## Notes

- Also runs when a script calls **Set Selected Index**.
- Belongs to a **2D Dropdown** component.
- To run it from another script, such as a Scene Layer Script, drag from the actor's **Get** node and choose **Assign On Selection Changed** ([React to an actor's events](../scene-scripts.md#react-to-an-actors-events)).
