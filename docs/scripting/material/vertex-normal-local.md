---
node: input.vertexNormal
---

# Vertex Normal (Local)

Returns the vertex normal in the component's own space, including morph target changes.

## Outputs

| Pin | Type |
| --- | --- |
| Normal | Vector3 |

## Notes

- An imported Model's own rotation inside its file is included: (0, 1, 0) points to the Model's top. Only where one file uses the same mesh several times at different angles can copies read as one another.
- [**Vector Transform**](vector-transform.md) brings it into world, view or tangent space.
- Only in Surface and Landscape materials.
