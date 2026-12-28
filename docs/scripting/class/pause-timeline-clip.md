---
node: timelineClip.pause
---

# Pause Timeline Clip

Stops a Timeline Clip where it is.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | Timeline Clip Reference | The clip, from [Get Scene Timeline Clip](get-scene-timeline-clip.md). |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- An **Auto Play** clip paused in **Event Begin Play** does not start by itself.
- **Play Timeline Clip** or **Reverse Timeline Clip** continues from there.
- See [Play clips in the game](../../scenes/timeline.md#play-clips-in-the-game).
