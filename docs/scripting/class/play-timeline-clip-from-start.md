---
node: timelineClip.playFromStart
---

# Play Timeline Clip From Start

Plays a Timeline Clip forwards from its start.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | Timeline Clip Reference | The clip, from [Get Timeline Clip](get-scene-timeline-clip.md). |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- Same as moving the clip to 0 seconds, then **Play Timeline Clip**.
- With a **Play Rate** below 0 a **Once** clip plays backwards from its end.
- See [Play clips in the game](../../scenes/timeline.md#play-clips-in-the-game).
