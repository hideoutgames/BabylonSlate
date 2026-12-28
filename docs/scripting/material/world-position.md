---
node: input.worldPosition
---

# World Position

Returns the position of the surface point in world space, in world units (centimetres).

## Outputs

| Pin | Type |
| --- | --- |
| Position | Vector3 |

## Notes

- A node that also feeds **World Position Offset** returns the position before the offset.
- Only in Surface, Landscape, Decal and Portal materials.
- In a Decal material, it is the surface point under the decal.
- In a Portal material, it is the place on the opening itself, not of what is seen through it. It is the same place in every view: through another [Portal](../../components/portal.md), and in a [Mirror](../../components/mirror.md).
