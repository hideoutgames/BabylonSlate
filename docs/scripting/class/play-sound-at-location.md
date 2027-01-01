---
node: audio.playAtLocation
---

# Play Sound at Location

Plays an Audio asset at a fixed point in the world.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Sound | Audio Asset | With none chosen or connected, the node plays nothing and **Handle** names no sound; **Compiler Results** shows a warning. |
| Location | Vector3 | Where the sound is heard from. Required: with nothing connected or typed in, **Compiler Results** shows an error. |
| Volume | Float | Level from 0 to 1, multiplied with the Audio asset's own volume. Defaults to 1, and other values are clamped. |
| Pitch Multiplier | Float | Multiplies the Audio asset's pitch, from 0.25 to 4. Defaults to 1. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |
| Handle | SoundHandle |

## Notes

- The sound stays at **Location** however the actor running the graph moves.
- **Location** matters only when the Audio asset uses a Sound Attenuation asset; otherwise the sound has no place and plays at the same level everywhere.
- For a sound that moves with something, use [Play Sound Attached](play-sound-attached.md), and for one that is nowhere in the scene, such as a menu's, [Play Sound 2D](play-sound-2d.md).
- Keep **Handle** to stop, fade or change the sound later.
