---
node: input.vertexColor
---

# Vertex Color

Returns the vertex color painted on the mesh, including alpha.

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| RGBA | Vector4 | Red, green, blue and alpha. |
| RGB | Vector3 | Red, green and blue only. |
| A | Float | Alpha only. |

## Notes

- A mesh without vertex colors gives white, with an alpha of 1.
- Only in Surface and Landscape materials.
