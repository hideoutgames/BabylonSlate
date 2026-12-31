---
node: flow.event.focusActivate
---

# Event On Focus Activate

Runs when the focused 2D element is activated from the keyboard or gamepad.

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- Fires when the activate input is released while the element still has focus. When the game's window loses focus or the gamepad disconnects while it is held, it does not fire. On a focused form control, <kbd>Space</kbd> and <kbd>Enter</kbd> fire it as they are pressed, once per press, after the control's own change.
- The <kbd>Enter</kbd> that confirms a text edit raises [**Event On Text Submitted**](event-on-text-submitted.md) instead.
- Pointer clicks and taps on a **2D Button** raise [**Event On Click**](event-on-click.md) instead.
- To run it from another script, such as a Scene Layer Script, drag from the actor's **Get** node and choose **Assign On Focus Activate** ([React to an actor's events](../scene-scripts.md#react-to-an-actors-events)).
