---
node: space.transformPosition
---

# Position Transform (Local to World)

Turns a position from one space into another, such as from the component's own space into the world.

## Inputs

| Pin | Type | Default | Description |
| --- | --- | --- | --- |
| Position | Vector3 | (0, 0, 0) | The position, in centimetres, as the **Source** space tells it. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Position | Vector3 | The same place, as the **Destination** space tells it. |

## Settings

| Setting | Description |
| --- | --- |
| Source | The space the position is in: Local, World or View. Default Local. |
| Destination | The space to bring it into. Default World. |

## Spaces

| Space | Measured from | Along |
| --- | --- | --- |
| Local | The component's origin | The component's right, up and forward, before its scale |
| World | The world's origin | World X, Y (up) and Z |
| View | The camera | The camera's right, its up, and away from it |

## Notes

- [**World Position**](world-position.md) brought from World to Local gives a mask that moves, turns and grows with the mesh. On a mesh that no animation poses it equals [**Vertex Position (Local)**](vertex-position-local.md). On an animated one it follows the pose, which Vertex Position (Local) does not.
- From Local to World, (0, 0, 0) is the component's own origin.
- The Z of a place in View is its distance along the camera's view.
- An imported Model counts as one whole, in centimetres, however its file places its parts. Where one file uses the same mesh several times, every copy reads as the first, which is wrong for one that stands elsewhere in the file.
- For a direction instead of a place, use [**Vector Transform**](vector-transform.md).
- A component scaled to 0 along an axis has no Local to go into: the result is (0, 0, 0).
- Only in Surface, Landscape and Decal materials. In a Decal material, Local is measured from the decal's origin along its own axes, without its size.
