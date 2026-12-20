---
node: texture.rotator
---

# Rotator

Rotates UV coordinates around a centre point.

## Inputs

| Pin | Type | Default | Description |
| --- | --- | --- | --- |
| UV | Vector2 |  | Where to start from. When unconnected, uses the mesh UV, the particle UV or [**Screen UV**](screen-uv.md), depending on the material's domain. |
| Center | Vector2 | (0.5, 0.5) | The point the UV turns around. |
| Angle (Degrees) | Float | 0 | How far to turn, in degrees. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Vector2 |

## Notes

- V grows downward, so a positive Angle turns the UV clockwise as you see it, which turns the texture counter-clockwise: at 90, UV (1, 0.5), the middle of the right edge, becomes (0.5, 1), the middle of the bottom edge.
- Multiply [**Time**](time.md) into Angle to spin a texture: a factor of 360 turns it once a second.
- To turn by an angle in radians, put [**Radians to Degrees**](radians-to-degrees.md) in front of Angle.
- [**Transform UV**](transform-uv.md) rotates around UV (0, 0) instead.
