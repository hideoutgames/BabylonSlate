---
node: audio.isSoundPaused
---

# Is Sound Paused

Returns true while Pause Sound holds a playing sound.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Handle | SoundHandle | The sound's handle from **Play Sound** or **Play Sound At Location**. |

## Outputs

| Pin | Type |
| --- | --- |
| Paused | Boolean |

## Notes

- False for a sound only the game pause holds, and for a handle whose sound has ended or stopped.
