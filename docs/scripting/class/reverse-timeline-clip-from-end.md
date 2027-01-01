---
node: timelineClip.reverseFromEnd
---

# Reverse Timeline Clip From End

Plays a Timeline Clip backwards from its end.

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

- Same as moving the clip to its **Length**, then [**Reverse Timeline Clip**](reverse-timeline-clip.md), wherever the clip is. To slide a menu out the way it came in, **Reverse Timeline Clip** goes back from where the clip is now.
- With a **Play Rate** below 0 it plays forwards, from the clip's start, in every **Loop Mode**.
- See [Play clips in the game](../../scenes/timeline.md#play-clips-in-the-game).
