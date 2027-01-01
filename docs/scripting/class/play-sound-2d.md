---
node: audio.play2D
---

# Play Sound 2D

Plays an Audio asset with no place in the world, at the same level wherever the listener is.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Sound | Audio Asset | With none chosen or connected, the node plays nothing and **Handle** names no sound; **Compiler Results** shows a warning. |
| Volume | Float | Level from 0 to 1, multiplied with the Audio asset's own volume. Defaults to 1, and other values are clamped. |
| Pitch Multiplier | Float | Multiplies the Audio asset's pitch, from 0.25 to 4. Defaults to 1. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |
| Handle | SoundHandle |

## Notes

- Use it for the sounds of menus, buttons and HUDs, for music, and for anything else that is not somewhere in the scene.
- It ignores the Audio asset's [Sound Attenuation](../../assets/sound-attenuation.md), so one asset can serve an interface sound here and a placed sound in [Play Sound at Location](play-sound-at-location.md) or [Play Sound Attached](play-sound-attached.md).
- Whether the sound loops follows the Audio asset's **Loop** setting.
- It works in any graph, such as the Game Instance's or a [Scene Layer](../../scenes/scene-layers.md)'s.
- Sound starts only after the player has clicked or tapped the game view, or pressed a key. See [When sound starts](../../audio/index.md#when-sound-starts).
- Keep **Handle** to [stop](stop-sound.md), [pause](pause-sound.md), [fade](fade-out-sound.md) or change the sound's [volume](set-sound-volume.md) or [pitch](set-sound-pitch.md) later.
