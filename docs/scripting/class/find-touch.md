---
node: input.findTouch
---

# Find Touch

Returns the touch with a given finger number this tick.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Finger | Int | The finger number from a touch event, such as [Event On Touch Began](event-on-touch-began.md). |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Found | Bool | False when no touch has this finger number this tick. |
| Touch | Touch | The whole touch as a single structure. |
| Position | Vector2 | Where the touch is now, in pixels from the top-left corner of the game view. |
| Delta | Vector2 | How far the touch moved this tick, in pixels. |
| Pressure | Float | From 0 to 1. Fingers and mice without pressure report 0.5. |
| Phase | TouchPhase | **Began**, **Moved**, **Stationary**, **Ended** or **Cancelled** this tick. |

## Notes

- A touch keeps its finger number until it ends, so storing the number from **Event On Touch Began** lets you follow one finger, for example a virtual stick on one side of the screen.
- When **Found** is false, **Phase** reads **Ended** and the other outputs are zero. Check **Found** before you read **Phase**.
