---
node: audio.getSoundPitch
---

# Get Sound Pitch

Returns the pitch multiplier of a playing sound.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Handle | SoundHandle | The sound's handle from **Play Sound** or **Play Sound At Location**. |

## Outputs

| Pin | Type |
| --- | --- |
| Pitch Multiplier | Float |

## Notes

- The multiplier the sound plays with, from **Play Sound**, **Play Sound At Location** or [Set Sound Pitch](set-sound-pitch.md), kept between 0.25 and 4. 1 when none was given.
- It multiplies the Audio asset's own pitch, which it does not include.
- 0 once the sound has ended or was stopped.
