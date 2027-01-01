---
node: input.objectBounds
---

# Object Bounds

Returns half the size of the object along the world's X, Y and Z axes, in world units (centimetres).

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Extent | Vector3 | From the middle of the object's box to its sides. Multiply it by 2 for the full size. |

## Use it

To let a color run from the bottom to the top of any object, take the Y of [**World Position**](world-position.md) minus [**Object Position**](object-position.md), divide it by the Y of **Extent**, and [**Remap**](remap.md) the result from -1 and 1 to 0 and 1.

## Notes

- The box is along the world's axes and holds the object as it is turned, so it changes as the object turns. A 100 cm cube gives 50 on each axis, and about 71 on two of them when turned by 45 degrees.
- Includes the scale of the actor, its parents and the component.
- An imported Model counts as one object, with all its meshes. On a Landscape, the object is the section being drawn. Each plant of a [Foliage](../../components/foliage.md) has its own.
- The box is that of the Model at rest. Animations, morph targets, a Deformer and **World Position Offset** do not change it. A [Cable](../../components/cable.md) and a [Dynamic Runtime Mesh](../../components/dynamic-runtime-mesh.md) count as they are now.
- The same for every pixel of one mesh, and separate for each instance.
- Only in Surface and Landscape materials.
