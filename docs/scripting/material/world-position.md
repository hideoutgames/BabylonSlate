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
- Only in Surface, Landscape and Decal materials. In a Decal material, it is the surface point under the decal.
