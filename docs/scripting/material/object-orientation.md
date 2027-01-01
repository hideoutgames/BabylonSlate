---
node: input.objectOrientation
---

# Object Orientation

Returns the direction the mesh's own up axis (Y) points in the world.

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Up | Vector3 | Length 1. (0, 1, 0) for a mesh that stands upright. |

## Notes

- On an imported Model it is the up axis of the whole Model, however its file turns the mesh inside it. Where one file uses the same mesh several times, every copy reads as the first, which is wrong for one at another angle.
- The same for every pixel of one mesh, and separate for each instance.
- Only in Surface and Landscape materials.
