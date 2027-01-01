---
node: timelineClip.isReversed
---

# Is Timeline Clip Reversed

Returns true when a Timeline Clip plays, or last played, in reverse.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Target | Timeline Clip Reference | The clip, from [Get Timeline Clip](get-scene-timeline-clip.md). |

## Outputs

| Pin | Type |
| --- | --- |
| Reversed | Bool |

## Notes

- It tells which node played it last: false after **Play Timeline Clip**, true after **Reverse Timeline Clip**. A [**Play Rate**](get-timeline-clip-play-rate.md) below 0 turns either around and does not change it. A **Ping Pong** clip changes it at each turn.
- See [Play clips in the game](../../scenes/timeline.md#play-clips-in-the-game).
