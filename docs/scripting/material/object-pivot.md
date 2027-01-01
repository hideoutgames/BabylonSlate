---
node: input.objectPivot
---

# Object Pivot

Returns where the object's component stands in world space, in world units (centimetres): the point it turns and scales around.

## Outputs

| Pin | Type |
| --- | --- |
| Position | Vector3 |

## Use it

Subtract it from [**World Position**](world-position.md) for a position that moves with the object, for example to let a plant sway more the higher a point is above its root.

## Notes

- The same for every pixel of one mesh, and separate for each instance and each plant of a [Foliage](../../components/foliage.md).
- For the middle of the object, use [**Object Position**](object-position.md).
- All meshes of an imported Model give the same place, wherever they stand in its file. So do all sections of a Landscape: the place of its actor, which is in the middle of the Landscape.
- Only in Surface, Landscape and Decal materials. In a Decal material, it is the decal's own centre.
