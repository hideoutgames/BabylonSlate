---
node: input.vertexPosition
---

# Vertex Position (Local)

Returns the vertex position in the component's own space, in centimetres, including morph target changes.

## Outputs

| Pin | Type |
| --- | --- |
| Position | Vector3 |

## Notes

- Before the component's own position, rotation and scale: a component scaled to 2 gives the same values. The scale an imported Model was [imported with](../../editor/importing.md#models) and the way its file places the mesh are included, so its values read as a shape's do. Where one file uses the same mesh several times, every copy reads as the first, which is wrong for one that stands elsewhere in the file.
- It does not follow an animation: a part that a clip moves, or a skinned Model that a clip poses, reads as the file has it at rest. A skinned Model reads in the pose it was skinned in, moved and turned as a whole by its first joint: if that joint rests 20 degrees away from where it was skinned, every vertex reads turned by 20 degrees.
- [**Position Transform**](position-transform.md) brings it into world or view space.
- Only in Surface and Landscape materials.
