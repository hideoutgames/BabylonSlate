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

- Before the component's own position, rotation and scale: a component scaled to 2 gives the same values. An imported Model's **Import Scale** and the way its file places the mesh are included, so its values read as a shape's do. Only where one file uses the same mesh several times can copies read as one another.
- [**Position Transform**](position-transform.md) brings it into world or view space.
- Only in Surface and Landscape materials.
