---
node: input.particleSize
---

# Particle Size

Returns the width and height of the particle being drawn, in world units (centimetres).

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Size | Vector2 | X is the width and Y is the height, before the particle's rotation. |

## Use it

To keep the grain of a tiling texture the same on small and large particles, [**Divide**](divide.md) **Size** by the width one tile should have, and [**Multiply**](multiply.md) the [**UV**](uv.md) by the result.

## Notes

- Size times **Scale** of the emitter, including size over life and the scale of the actor.
- The same for every pixel of one particle.
- In the Material preview, which shows no particles, it is (0, 0).
- Only in Particle materials, in the fragment stage.
