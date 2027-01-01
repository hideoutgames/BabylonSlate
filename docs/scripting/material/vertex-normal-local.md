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

- An imported Model's own rotation inside its file is included: (0, 1, 0) points to the Model's top. Where one file uses the same mesh several times, every copy reads as the first, which is wrong for one at another angle.
- It does not follow an animation: it is the normal of the Model at rest.
- [**Vector Transform**](vector-transform.md) brings it into world, view or tangent space.
- Only in Surface and Landscape materials.
