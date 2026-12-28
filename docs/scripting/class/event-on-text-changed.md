---
node: flow.event.textChanged
---

# Event On Text Changed

Runs when the text of a text display component changes.

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Exec |  |
| Text | String | The new text. |

## Notes

- Runs only when the text actually changes; setting the text from inside this event does not run it again.
- Text given to an actor in the tick that spawns it is there at once; the event runs right after the actor's [Event Begin Play](event-begin-play.md).
- Belongs to **3D Text**, **2D Text** and **2D Rich Text** components.
- To run it from another script, such as a Scene Layer Script, drag from the actor's **Get** node and choose **Assign On Text Changed** ([React to an actor's events](../scene-scripts.md#react-to-an-actors-events)).
- A **2D Text Input** control has its own text-changed event.
