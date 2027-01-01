---
node: space.transformVector
---

# Vector Transform (Tangent to World)

Turns a direction from one space into another, such as from the surface's tangent space into the world.

## Inputs

| Pin | Type | Default | Description |
| --- | --- | --- | --- |
| Vector | Vector3 | (0, 0, 1) | The direction, as the **Source** space tells it. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Vector | Vector3 | The same direction, as the **Destination** space tells it. |

## Settings

| Setting | Description |
| --- | --- |
| Source | The space the vector is in: Tangent, Local, World or View. Default Tangent. |
| Destination | The space to bring it into. Default World. |

## Spaces

| Space | X | Y | Z |
| --- | --- | --- | --- |
| Tangent | Along growing U | Toward the top of the image | Out of the surface, along its normal |
| Local | The component's right | The component's up | The component's forward |
| World | World X | World Y, which is up | World Z |
| View | The camera's right | The camera's up | Away from the camera |

## Notes

- A decoded normal map brought from Tangent to World gives the same normal as [**Normal Map**](normal-map.md). Decode its color first: times 2, minus 1.
- Local follows the component's scale, as in Unreal Engine: on a component scaled to 2, a vector from Local to World comes out twice as long, and from World to Local half as long. Put [**Normalize**](normalize.md) after it where only the direction counts.
- From Local to World, (0, 1, 0) points where [**Object Orientation**](object-orientation.md) does. An imported Model counts as one whole, however its file turns its parts. Where one file uses the same mesh several times, every copy reads as the first, which is wrong for one of another size or angle.
- For a place instead of a direction, use [**Position Transform**](position-transform.md).
- It turns a normal as any direction, so on a component scaled more along one axis than another the result no longer stands square to the surface. [**World Normal**](world-normal.md) does.
- On a mesh without stored tangents, each pixel works tangent space out from the UVs, and without UVs only its Z counts. **World Position Offset** cannot, so there only the Z of a tangent vector counts on such a mesh.
- A component scaled to 0 along an axis has no Local to go into: the result is (0, 0, 0).
- Only in Surface, Landscape, Decal and Post-Process materials. In a Decal material, Local is the decal's own axes, without its size. A Post-Process material has World and View only.
