---
node: audio.play
---

# Play Sound

Plays an Audio asset, positioned at the actor running the graph when the sound is spatial.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Asset | Audio Asset | With none chosen or connected, the node plays nothing and **Handle** names no sound; **Compiler Results** shows a warning. |
| Volume | Float | Level from 0 to 1, multiplied with the Audio asset's own volume. Defaults to 1, and other values are clamped. |
| Pitch Multiplier | Float | Multiplies the Audio asset's own pitch. Defaults to 1, and is kept between 0.25 and 4. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |
| Handle | SoundHandle |

## Notes

- Whether the sound loops follows the Audio asset's Loop setting.
- A sound is spatial when its Audio asset uses a Sound Attenuation asset. For a sound that must never be, such as a menu's, use [Play Sound 2D](play-sound-2d.md).
- The sound follows the actor. When the actor is destroyed it plays on where the actor was, a looping one until something stops it. An [**Audio**](../../components/audio.md) component's sound stops with its actor.
- Sound starts only after the player has clicked or tapped the game view, or pressed a key. See [When sound starts](../../audio/index.md#when-sound-starts).
- Keep **Handle** to [stop](stop-sound.md), [pause](pause-sound.md), [fade](fade-out-sound.md) or change the sound's [volume](set-sound-volume.md) or [pitch](set-sound-pitch.md) later.
