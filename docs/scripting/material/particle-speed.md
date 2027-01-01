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
- In a [Particle Graph](../particle/index.md) it is the speed in the particle's [**Direction**](../particle/direction.md), which Apply Velocity moves it by. A particle that only [**Update Position**](../particle/update-position.md) moves reads the speed it was born with, such as 0, unless you give it its velocity with [**Update Direction**](../particle/update-direction.md).
- The same for every pixel of one particle.
- In the Material preview, which shows no particles, it is 0.
- Only in Particle materials, in the fragment stage.
