---
node: input.getAxisValue
---

# Get Input Axis Value

Returns an Input Axis's value this tick.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Input Axis | InputType | The Input Axis to read. Pick it from the pin's dropdown or the Inspector, which list only Input Axis assets, or wire one in. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Value | Float | The value [Event Input Axis](event-input-axis.md) runs with this tick: a number from -1 to 1 for a 1D axis, a Vector2 for a 2D axis. Zero while the axis is at rest. |

## Settings

| Setting | Description |
| --- | --- |
| Axis Dimensions | Sets whether **Value** is a single number (1D) or an X and Y pair (2D) while the Input Axis is not chosen on the node. |

## Notes

- Choosing the Input Axis sets **Value** to the axis's dimensions, as on [Event Input Axis](event-input-axis.md).
- It reads the same input as the event, so the two always agree within a tick.
- Works in any graph of a Class, including functions, [Event Tick](event-tick.md) and events that are not input events.
- Zero while the game is paused for an object that does not tick on pause, since it gets no input events then, and when the window loses focus, as every held control is released.
- With no Input Axis chosen and nothing wired in, it is always zero, and **Compiler Results** shows a warning.
- In Code, call `this.ctx.getInputAxisValue(input)`, which returns a number or an `{ x, y }` pair by the axis's dimensions.
