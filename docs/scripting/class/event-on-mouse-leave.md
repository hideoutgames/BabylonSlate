---
node: flow.event.onMouseLeave
---

# Event On Mouse Leave

Runs when the pointer moves off a 2D Button.

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- Belongs to a **2D Button** component. Only in Scene Layer Actor classes.
- To run it from another script, such as a Scene Layer Script, drag from the actor's **Get** node and choose **Assign On Mouse Leave** ([React to an actor's events](../scene-scripts.md#react-to-an-actors-events)).
- Runs only after [Event On Mouse Enter](event-on-mouse-enter.md) ran: not for a pointer that came over the button while **Is Enabled** was off.
