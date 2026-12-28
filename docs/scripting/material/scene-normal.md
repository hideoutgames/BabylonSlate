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
- Needs the scene's normal buffer. If it is unavailable, the pass is skipped and an error appears on this node.
- Only in Post-Process materials, in the fragment stage.
