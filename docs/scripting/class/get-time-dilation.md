---
node: time.getTimeDilation
---

# Get Time Dilation

Returns how fast game time runs.

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Time Dilation | Float | 1 is normal speed, 0.5 half speed, 2 double speed and 0 frozen. |

## Notes

- Change it with [**Set Time Dilation**](set-time-dilation.md) or the `slomo` console command.
- Not available in [editor tools](../editor-scripting.md#nodes-that-need-a-game)' graphs, which run without a game. In an editor tool written in Code it returns 1.
