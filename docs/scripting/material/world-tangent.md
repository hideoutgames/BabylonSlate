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

- Points toward growing U.
- Reads the tangents stored in the mesh. For a mesh without them, such as the engine's own shapes, each pixel works it out from the UVs.
- In **World Position Offset**, a mesh without tangents gives (0, 0, 0).
- A mesh with neither tangents nor UVs gives (0, 0, 0).
- Only in Surface, Landscape and Decal materials. In a Decal material, it follows the decal's local X across the surface.
