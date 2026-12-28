---
node: time.getCurrentFrameCount
---

# Get Current Frame Count

Returns how many logic frames the game has finished since Play started.

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Frame Count | Int | Logic frames finished before the current one. It reads 0 during the first frame. |

## Notes

- A logic frame is one run of the game's scripts: one for every frame the game presents, at the display's refresh rate or the frame cap. The count goes up by one every frame and keeps counting across scene changes, so it rises faster on a faster display and is not a clock. Use [**Get Game Time in Seconds**](get-game-time-in-seconds.md) to measure time.
- Frames the game does not run, such as while it is paused with **Pause** in the editor or loading a scene, do not count.
- After a [**Delay**](delay.md) of 0 called from [**Event Tick**](event-tick.md), a graph reads the same count as before it, because the Delay continues in the same frame. Code that waits with `await` goes on just after that frame has finished, so it reads one more.
- Not available in [editor tools](../editor-scripting.md#nodes-that-need-a-game)' graphs, which run without a game. In an editor tool written in Code it returns 0.
