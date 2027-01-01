---
node: input.particleSpeed
---

# Particle Speed

Returns how fast the particle being drawn is moving, in world units (centimetres) per second.

## Outputs

| Pin | Type |
| --- | --- |
| Speed | Float |

## Use it

To make fast sparks brighter, [**Remap**](remap.md) **Speed** from 0 and the emitter's **Speed** to 0 and 1, and [**Multiply**](multiply.md) the color by the result.

## Notes

- Includes the emitter's **Speed Over Life**, **Speed Limit** and **Drag**, and the scale of the actor.
- With **Space** set to Local, the movement of the actor itself does not count.
- The same for every pixel of one particle.
- In the Material preview, which shows no particles, it is 0.
- Only in Particle materials, in the fragment stage.
