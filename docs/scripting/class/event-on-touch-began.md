---
node: input.onTouchBegan
---

# Event On Touch Began

Runs when a finger, a pen or the left mouse button touches the game view.

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Then | Exec |  |
| Touch | Touch | The whole touch as a single structure. |
| Finger | Int | The touch's finger number. It stays the same until the touch ends. |
| Position | Vector2 | Where the touch began, in pixels from the top-left corner of the game view. |

## Notes

- Runs once for each new touch in a tick, in the order the touches began.
- A new touch takes the lowest finger number not in use, starting at 0. Use [Find Touch](find-touch.md) to follow it in later ticks.
- Touches that start on a [2D Joystick](../../components/2d-joystick.md), or on a Scene Layer control such as a [2D Slider](../../components/2d-slider.md), [2D Checkbox](../../components/2d-checkbox.md) or [2D Text Input](../../components/2d-text-input.md), belong to that control and are not reported. A [2D Button](../../components/2d-button.md) press is still reported.
- Each touch runs on its own: after a [Delay](delay.md), the outputs are still those of the touch that run began with.
- Only in event graphs of classes that support [**Event Tick**](event-tick.md), not in functions or Animation Graphs.
