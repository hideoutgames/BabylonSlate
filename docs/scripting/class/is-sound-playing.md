---
node: audio.isSoundPlaying
---

# Is Sound Playing

Returns whether a sound is still playing.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Handle | SoundHandle | The sound's handle from **Play Sound** or **Play Sound at Location**. |

## Outputs

| Pin | Type |
| --- | --- |
| Playing | Bool |

## Notes

- True from the node that plays the sound until the sound ends, is stopped or has faded out. A looping sound plays until it is stopped.
