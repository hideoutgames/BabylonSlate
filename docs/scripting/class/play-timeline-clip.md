---
node: timelineClip.play
---

# Play Timeline Clip

Plays a Timeline Clip forwards from where it is.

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

- A **Once** clip at its end starts over from the start.
- With a **Play Rate** below 0 it plays backwards, and a **Once** clip at its start starts over from the end.
- A clip that has not played yet, or was stopped, starts at the end it comes from in every **Loop Mode**. After **Set Timeline Clip Position** it starts from there.
- While the [game is paused](set-game-paused.md), a clip of a Scene Layer with **Tick on Pause** plays on, and so does one that something with **Tick on Pause** created. Any other clip shows its values at once and moves on when the game resumes. The other nodes that control a clip act at once then too.
- Nothing happens while the clip's Scene or Scene Layer is still loading.
- See [Play clips in the game](../../scenes/timeline.md#play-clips-in-the-game).
