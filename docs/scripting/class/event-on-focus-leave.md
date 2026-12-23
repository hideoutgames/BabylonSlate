---
node: flow.event.focusLeave
---

# Event On Focus Leave

Runs when a 2D element loses focus.

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- Belongs to 2D elements that can take focus: **2D Button**, **2D Focus Target** and interactive controls such as **2D Slider** and **2D Checkbox**.
- To run it from another script, such as a Scene Layer Script, drag from the actor's **Get** node and choose **Assign On Focus Leave** ([React to an actor's events](../scene-scripts.md#react-to-an-actors-events)).
- Runs before [**Event On Focus Enter**](event-on-focus-enter.md) on the element that takes focus next.
