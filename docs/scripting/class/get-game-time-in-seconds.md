---
node: time.getGameTimeSeconds
---

# Get Game Time in Seconds

Returns the game time since Play started, scaled by time dilation.

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Seconds | Float | Seconds of game time, including the current frame. 0 before the first frame. |

## Notes

- Adds up [**Get Delta Seconds**](get-delta-seconds.md) of every frame, so it slows with [**Set Time Dilation**](set-time-dilation.md) and stops while the game is paused, by [**Set Game Paused**](set-game-paused.md) or the editor's **Pause** button.
- Keeps counting across scene changes.
- Use it for gameplay timers that should follow slow motion, such as a cooldown. For time that ignores time dilation, use [**Get Real Time in Seconds**](get-real-time-in-seconds.md).
- Not available in [editor tools](../editor-scripting.md#nodes-that-need-a-game)' graphs, which run without a game. In an editor tool written in Code it returns 0.
