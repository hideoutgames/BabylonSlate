---
node: time.getRealTimeSeconds
---

# Get Real Time in Seconds

Returns the time since Play started, ignoring time dilation.

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Seconds | Float | Seconds since Play started, including the current frame. 0 before the first frame. |

## Notes

- Advances by each frame's full length whatever the time dilation, so it keeps normal speed during slow motion or a freeze. Use it for menus, UI animation and real-time cooldowns.
- Keeps counting while [**Set Game Paused**](set-game-paused.md) pauses the game, so a pause menu can animate with it. It stops only while the editor's **Pause** button pauses Play and while the game is in a hidden tab or in the background, and keeps counting across scene changes.
- For time that follows slow motion, use [**Get Game Time in Seconds**](get-game-time-in-seconds.md). For the clock time, use [**Get Time in Milliseconds**](get-time-in-milliseconds.md).
- Not available in [editor tools](../editor-scripting.md#nodes-that-need-a-game)' graphs, which run without a game. In an editor tool written in Code it returns 0.
