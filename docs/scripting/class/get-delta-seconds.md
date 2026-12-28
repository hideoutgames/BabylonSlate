---
node: time.getDeltaSeconds
---

# Get Delta Seconds

Returns the length of the current frame in seconds, scaled by time dilation.

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Delta Seconds | Float | Seconds the current frame covers, the same value [**Event Tick**](event-tick.md) gives. |

## Notes

- Works in any event or function, so you can scale movement by the frame without wiring the value from **Event Tick**.
- The value follows the frame rate: about 0.0167 at 60 frames a second, 0.0083 at 120. It is never more than **Max Physics Steps per Frame** physics steps (by default four steps at 60 Hz, about 0.067), however long a frame takes.
- Haptic measures the display's refresh rate and rounds each frame's time to whole refresh intervals, so on a steady display every frame returns exactly the same value, even where the browser's timers are coarse. What the rounding leaves over is added to later frames, so game time keeps pace with real time.
- The first frame after the game starts, resumes, or comes back from a hidden tab or the background returns 0.
- In [**Event Begin Play**](event-begin-play.md) and [**Event On Init**](event-on-init.md) it returns 0 when a scene starts, because no frame has run yet. For an object created during a frame, those events return that frame's value.
- Time dilation applies: at a dilation of 0.5 it returns half the frame's time.
- In [**Event On Hit**](event-on-hit.md) and the overlap events it returns the frame's value, not the length of the physics step that found the contact.
- Inside **Event Tick** of an actor with a [**Tick Interval**](event-tick.md#tick-interval), it returns that tick's **Delta Seconds**: the game time since the actor's previous tick. Inside [**Event Physics Tick**](event-physics-tick.md), and the functions it calls, it returns the physics step's length. Anywhere else, including a function or Delay that continues after those events, it returns the frame's value.
- Not available in [editor tools](../editor-scripting.md#nodes-that-need-a-game)' graphs, which run without a game. In an editor tool written in Code it returns 0.
