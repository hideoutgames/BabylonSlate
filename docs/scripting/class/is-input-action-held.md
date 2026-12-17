---
node: input.isActionHeld
---

# Is Input Action Held

Returns whether an Input Action is held this tick.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Input Action | InputType | The Input Action to read. Pick it from the pin's dropdown or the Inspector, which list only Input Action assets, or wire one in. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Held | Boolean | True from the tick [Event Input Action](event-input-action.md) runs **Started** until the tick it runs **Released**. |

## Notes

- It reads the same input as the event, so the two always agree within a tick: a tap that starts and ends between two ticks runs **Started** and **Released** but is never held.
- Works in any graph of a Class, including functions, [Event Tick](event-tick.md) and events that are not input events.
- False while the game is paused for an object that does not tick on pause, since it gets no input events then, and when the window loses focus, as every held control is released.
- With no Input Action chosen and nothing wired in, it is always false, and **Compiler Results** shows a warning.
- In Code, call `this.ctx.isInputActionHeld(input)` or `Engine.Input.isInputActionHeld(input)`.
