---
node: input.onTouchMoved
---

# Event On Touch Moved

Runs when a touch moves across the game view.

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Then | Exec |  |
| Touch | Touch | The whole touch as a single structure. |
| Finger | Int | The touch's finger number. |
| Position | Vector2 | Where the touch is now, in pixels from the top-left corner of the game view. |
| Delta | Vector2 | How far the touch moved this tick, in pixels. |

## Notes

- Runs at most once for each touch in a tick, however many times it moved.
- For a touch that began this tick, **Delta** is the movement since it began.
- Each touch runs on its own: after a [Delay](delay.md), the outputs are still those of the touch that run began with.
- Only in event graphs of classes that support [**Event Tick**](event-tick.md), not in functions or Animation Graphs.
