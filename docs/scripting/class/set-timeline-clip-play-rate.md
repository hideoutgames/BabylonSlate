---
node: timelineClip.setPlayRate
---

# Set Timeline Clip Play Rate

Sets how fast a Timeline Clip plays.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | Timeline Clip Reference | The clip, from [Get Timeline Clip](get-scene-timeline-clip.md). |
| Play Rate | Float | 1 plays at the authored speed, 2 twice as fast, 0 holds still, -1 backwards at the authored speed. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- A negative rate turns the clip around: after **Play Timeline Clip** it plays backwards, and after [**Reverse Timeline Clip**](reverse-timeline-clip.md) forwards. A clip that plays when the rate changes sign turns where it is.
- Its event keys fire in the order it passes them, and **On Finished** runs at the end it reaches: the start, when it plays backwards.
- It changes this copy of the clip only; the clip's **Play Rate** in the editor stays as it is.
- See [Play clips in the game](../../scenes/timeline.md#play-clips-in-the-game).
