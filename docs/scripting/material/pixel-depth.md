---
node: input.pixelDepth
---

# Pixel Depth

Returns how deep into the view this point of the surface is.

Subtract its Distance from [**Scene Depth**](scene-depth.md)'s to get how far behind the surface the scene is.

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Depth | Float | 0 at the camera's near plane, 1 at its far plane, as Scene Depth's Depth. |
| Distance | Float | Centimetres from the camera, measured along its view direction. |

## Notes

- It is the surface's own depth, so it needs nothing from the scene and works everywhere the Material draws.
- For the distance from the camera in any direction, use [**Distance**](distance.md) between [**World Position**](world-position.md) and [**Camera Position**](camera-position.md).
- Only in Surface and Landscape materials, in the fragment stage.
