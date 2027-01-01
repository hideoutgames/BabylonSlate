---
node: input.objectPosition
---

# Object Position

Returns the middle of the object in world space, in world units (centimetres): the centre of the box around everything its component draws.

## Outputs

| Pin | Type |
| --- | --- |
| Position | Vector3 |

## Notes

- The same for every pixel of one mesh, and separate for each instance and each plant of a [Foliage](../../components/foliage.md).
- The middle is not always where the actor stands: a character's pivot is often at its feet. For that place, use [**Object Pivot**](object-pivot.md).
- An imported Model counts as one object, with all its meshes. On a Landscape, the object is the section being drawn, so a pattern that starts from it has a seam between sections. [**Object Pivot**](object-pivot.md) gives one place for the whole Landscape.
- The box is that of the Model at rest. Animations, morph targets, a Deformer and **World Position Offset** do not move it. A [Cable](../../components/cable.md) and a [Dynamic Runtime Mesh](../../components/dynamic-runtime-mesh.md) count as they are now.
- Only in Surface, Landscape and Decal materials. In a Decal material, it is the decal's own centre.
