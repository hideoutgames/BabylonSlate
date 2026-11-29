---
node: time.getCurrentFrameCount
---

# Get Current Frame Count

Returns how many frames the game has finished since Play started.

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Frame Count | Integer | Frames finished before the current one. It reads 0 during the first frame. |

## Notes

- Goes up by one every frame and keeps counting across scene changes, so it rises faster on a faster display. Use [**Get Game Time In Seconds**](get-game-time-in-seconds.md) to measure time.
- Returns 0 in Editor Utility Objects, which do not run a simulation.
