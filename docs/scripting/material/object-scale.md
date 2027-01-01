---
node: input.objectScale
---

# Object Scale

Returns the scale of the mesh in the world along its own X, Y and Z axes.

## Outputs

| Pin | Type |
| --- | --- |
| Scale | Vector3 |

## Notes

- Includes the scale of the actor, its parents and the component, not the scale a Model was [imported with](../../editor/importing.md#models) or the sizes inside its file. Only where one file uses the same mesh several times can copies read as one another: at different sizes, or at different angles on an actor scaled more along one axis than another. Never negative, on a mirrored mesh either.
- [**Multiply**](multiply.md) a UV or [**Vertex Position (Local)**](vertex-position-local.md) by it to keep a pattern the same size on scaled meshes.
- The same for every pixel of one mesh, and separate for each instance.
- Only in Surface and Landscape materials.
