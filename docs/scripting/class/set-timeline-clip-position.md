---
node: timelineClip.setPosition
---

# Set Timeline Clip Position

Moves a Timeline Clip to a time and applies its values there.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | Timeline Clip Reference | The clip, from [Get Scene Timeline Clip](get-scene-timeline-clip.md). |
| Time | Float | Seconds from the clip's start, kept within its **Length**. |
| Fire Events | Bool | When on, the event keys from the old to the new time fire, in that direction. Off by default. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- With **Fire Events**, a key exactly at the new time fires too, and does not fire again when the clip plays on from there. A key exactly at the old time fires unless it already has.
- A playing clip keeps playing from the new time.
- See [Play clips in the game](../../scenes/timeline.md#play-clips-in-the-game).
