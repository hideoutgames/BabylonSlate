---
node: input.objectRadius
---

# Object Radius

Returns the radius of a sphere around the object, in world units (centimetres).

## Outputs

| Pin | Type |
| --- | --- |
| Radius | Float |

## Use it

Divide the distance between [**World Position**](world-position.md) and [**Object Position**](object-position.md) by **Radius** for a number that goes from 0 in the middle to 1 at the farthest point, whatever the size of the object.

## Notes

- The sphere stands around [**Object Position**](object-position.md) and reaches the farthest vertex.
- Includes the scale. On an object stretched more along one axis than another, it goes by the largest scale, but is never larger than a sphere around its [**Object Bounds**](object-bounds.md).
- An imported Model counts as one object, with all its meshes. On a Landscape, the object is the section being drawn. Each plant of a [Foliage](../../components/foliage.md) has its own.
- It is that of the Model at rest. Animations, morph targets, a Deformer and **World Position Offset** do not change it. A [Cable](../../components/cable.md) and a [Dynamic Runtime Mesh](../../components/dynamic-runtime-mesh.md) count as they are now.
- The same for every pixel of one mesh, and separate for each instance.
- Only in Surface and Landscape materials.
