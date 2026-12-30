---
node: input.sceneNormal
---

# Scene Normal

Returns the world-space normal of the scene geometry at a position on the screen.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| UV | Vector2 | Screen position to read, as [**Screen UV**](screen-uv.md) gives it: (0, 0) at the top left. The current pixel when unconnected. |

## Outputs

| Pin | Type |
| --- | --- |
| Normal | Vector3 |

## Notes

- The length is 1. (0, 0, 0) where there is only sky, and on water.
- It points out of the surface: toward the camera on a front face, and away from it where a two-sided surface shows its back.
- Unlit surfaces give a normal too: Sprites, Tilemaps and 3D Text that of their flat faces, and a Material with the Unlit shading model the same as a lit one.
- Needs the scene's normal buffer. If it is unavailable, the pass is skipped and an error appears on this node.
- Only in Post-Process materials, in the fragment stage.
