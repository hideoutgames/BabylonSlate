---
node: input.axisEvent
---

# Event Input Axis

Runs when a chosen Input Axis moves away from zero, stays active or returns to zero.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Input Binding | InputBinding | Selects the Input Axis to listen to. Pick it from the pin's dropdown or the Inspector (**None** clears it), or wire an Input Binding to use its Input field. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Started | Exec | Runs once when the axis moves away from zero. |
| Held | Exec | Runs every tick while the axis is not zero, including the tick it starts. Not for a tap shorter than a tick. |
| Released | Exec | Runs once when the axis returns to zero. Connect it to stop movement. |
| Value | Float | Current axis value. With **Started** it is the last value of the tick that is not zero, also for a tap shorter than a tick, and with **Released** zero. Several bindings of one axis add together; a 1D axis is clamped to -1 to 1 and a 2D axis to a length of 1 ([How controls combine](../../input/index.md#how-controls-combine)). |
| Held Seconds | Float | Seconds the axis has been away from zero. Zero on the first tick and while the axis is at zero. |
| Last Held Seconds | Float | Length in seconds of the most recent hold that ended, from its **Started** to its **Released**. Zero after a tap shorter than a tick. |

## Settings

| Setting | Description |
| --- | --- |
| Input Axis | The Input Axis asset to listen to, the same choice as the **Input Binding** pin's dropdown. Lists only Input Axis assets; ones that share a name show their folder. Hidden while **Input Binding** is wired. |
| Axis Dimensions | Sets whether **Value** is a single number (1D) or an X and Y pair (2D) when the axis is not chosen on the node. |

## Notes

- Choosing the Input Axis renames the node to **Event** and the asset's name, and sets **Value** to the axis's dimensions. With no Input Axis chosen and nothing wired into **Input Binding**, the event never runs, and **Compiler Results** shows a warning.
- Each output runs on its own: a [Delay](delay.md) after **Started** never holds back **Held** or **Released**.
- Only in event graphs of classes that support [**Event Tick**](event-tick.md), not in functions or Animation Graphs.
- An axis held as [**Set Game Paused**](set-game-paused.md) pauses the game for this object runs **Released** then, and none of the outputs run during the pause. One still held when the game resumes, pressed before the pause or during it, runs nothing until it is let go and pressed again.
- **Value** is a Vector2 for a 2D axis, and a number from -1 to 1 for a 1D axis.
- A **Mouse Axis** control adds [how far the mouse moved](../../input/index.md#mouse-movement) this tick, in pixels times its **Scale** and not clamped. **Held** then runs in each tick the mouse moves. It is a movement, not a rate, so do not multiply it by **Delta Seconds**.
- To read the value from another event or a function, use [Get Input Axis Value](get-input-axis-value.md).
- In a [Code](../code.md) class, `Engine.Input.bindAxis` runs handlers at the same moments ([Input in code](../code.md#input-in-code)).
