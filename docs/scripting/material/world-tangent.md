---
node: input.worldTangent
---

# World Tangent

Returns the surface tangent direction in world space, scaled to a length of 1.

## Outputs

| Pin | Type |
| --- | --- |
| Tangent | Vector3 |

## Notes

- Reads the tangents stored in the mesh. A mesh without them, such as the engine's own shapes, gives (0, 0, 0).
- Only in Surface, Landscape and Decal materials. In a Decal material, it follows the decal's local X across the surface.
