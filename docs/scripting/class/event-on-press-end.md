---
node: flow.event.onPressEnd
---

# Event On Press End

Runs when a press on a 2D Button ends.

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- Runs on release even if the pointer has moved away from the button.
- Belongs to a **2D Button** component. Only in Scene Layer Actor classes.
- To run it from another script, such as a Scene Layer Script, drag from the actor's **Get** node and choose **Assign On Press End** ([React to an actor's events](../scene-scripts.md#react-to-an-actors-events)).
