---
node: time.getFramesPerSecond
---

# Get Frames per Second

Returns how many frames the game showed per second, over the last second.

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Frames per Second | Float | The frames of the last second of real time, divided by that time. 0 before the first frame. |

## Notes

- It averages over one second of real time, so it changes smoothly and one slow frame lowers it at once.
- Time dilation and the game pause do not change it: it counts real frames.
- Text shows it with 6 significant digits, as every number; [Format Float](format-float.md) rounds it to fewer.
