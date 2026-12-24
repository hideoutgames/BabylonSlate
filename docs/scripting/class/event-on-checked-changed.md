---
node: flow.event.uiCheckedChanged
---

# Event On Checked Changed

Runs when a checkbox, radio button or toggle changes its checked state.

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Exec |  |
| Checked | Bool | True when the control is now checked. |

## Notes

- Choosing a **2D Radio Button** also runs this event on the radio button it unchecks in the same group.
- Belongs to **2D Checkbox**, **2D Radio Button** and **2D Toggle** components.
- To run it from another script, such as a Scene Layer Script, drag from the actor's **Get** node and choose **Assign On Checked Changed** ([React to an actor's events](../scene-scripts.md#react-to-an-actors-events)).
