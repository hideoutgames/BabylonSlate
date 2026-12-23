---
node: flow.event.onClick
---

# Event On Click

Runs when a 2D Button is clicked or tapped.

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- Fires when a press that began on the button is released while the pointer is still over it; activating a focused button from the keyboard or gamepad also runs it.
- Belongs to a **2D Button** component. Only in Scene Layer Actor classes.
- To run it from another script, such as a Scene Layer Script, drag from the actor's **Get** node and choose **Assign On Click** ([React to an actor's events](../scene-scripts.md#react-to-an-actors-events)).
