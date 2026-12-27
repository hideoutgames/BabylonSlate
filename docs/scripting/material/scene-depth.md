---
node: input.sceneDepth
---

# Scene Depth

Returns how deep into the view the rendered scene is: behind a surface, or at a position on the screen.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| UV | Vector2 | Screen position to read, as [**Screen UV**](screen-uv.md) gives it: (0, 0) at the top left. The current pixel when unconnected. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Depth | Float | 0 at the camera's near plane, 1 at its far plane and where there is only sky. |
| Distance | Float | Centimetres from the camera, measured along its view direction. The far plane's distance where there is only sky. |

## Notes

- Both are linear, not the raw depth-buffer value.
- Only in Post-Process and Surface materials, in the fragment stage.

### In Surface materials

- It gives the solid scene behind the surface. Subtract [**Pixel Depth**](pixel-depth.md)'s Distance for how far behind it is, or use [**Depth Fade**](depth-fade.md), which does that for you.
- With UV unconnected, a pixel beside an object in front of the surface reads the scene just next to that object. With UV connected, it reads whatever is there, in front or behind.
- It sees Opaque and Masked Materials, but no translucent surfaces, particles, decals, built-in water or other surfaces that read the scene's depth.
- An Opaque or Masked Material that uses it [draws after the rest of the scene](../../graphics/materials.md#materials-that-read-the-scenes-depth).
- It reads as only sky in Fast [Render Target Captures](../../components/render-target-capture.md), Mirrors, Reflection Probes, water's planar reflections and Scene Layers.

### In Post-Process materials

- Needs the scene's depth buffer. If it is unavailable, the pass is skipped and an error appears on this node.
