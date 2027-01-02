---
node: input.sceneColor
---

# Scene Color

Returns the color of the rendered scene behind a see-through surface, or at a position on the screen.

Use it for glass that bends or tints the view, heat haze, a force field or a magnifying lens.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| UV | Vector2 | Screen position to read, as [**Screen UV**](screen-uv.md) gives it: (0, 0) at the top left. The current pixel when unconnected. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| RGBA | Vector4 | Red, green, blue and alpha. |
| RGB | Vector3 | Red, green and blue only. |
| A | Float | Alpha only. Always 1 in Surface materials. |

## Notes

- Only in Surface and Post-Process materials, in the fragment stage.

### In Surface materials

- The material's **Blend Mode** must be **Translucent**, **Additive** or **Multiply**. In an Opaque or Masked one the node is an error, as in Unreal Engine: such a surface is part of the picture the node reads.
- For glass, set **Shading Model** to Unlit or leave **Base Color** black, connect RGB to **Emissive**, and set **Opacity** to 1, so the scene shows once and not twice.
- To bend the view, add a small offset to **Screen UV** and connect that to UV: for example the X and Y of a normal map times 0.02.
- It holds what is solid, with decals: Opaque and Masked materials and the sky. Other see-through surfaces, particles and water are not in it, so a surface with Opacity 1 hides those behind it. An Opaque or Masked material that [reads the scene's depth](../../graphics/materials.md#materials-that-read-the-scenes-depth) is not in it either.
- With UV connected it reads whatever is there, also an object in front of the surface. Compare [**Scene Depth**](scene-depth.md) at the same UV with [**Pixel Depth**](pixel-depth.md) to leave those out. Past the edge of the screen it repeats the color at the edge, so glass that bends the view shows streaks there: make the offset smaller near the edge.
- Fog between the camera and the surface is taken off the color, because the surface gets its own fog: a clear pane looks as if it were not there. On an **Additive** or **Multiply** surface, which fades out in fog, the color keeps its fog. Where something has less fog than the surface, such as a dark sky, the result can be below 0. Use [**Maximum**](maximum.md) with 0 before a [**Power**](power.md) or a [**Square Root**](square-root.md).
- With the **Scene Linear** color pipeline the values are linear light before tone mapping, and a bright lamp is far above 1. With **Display Space** they end at 1.
- In a [Render Target Capture](../../components/render-target-capture.md), a [Reflection Probe](../../components/reflection-probe.md), a [Mirror](../../components/mirror.md) and water's planar reflections it reads what is behind the surface in that picture. Mirrors and planar reflections show see-through surfaces only on a mesh that also has an Opaque or Masked material, such as a window in its frame. In Scene Layers it reads black.
- While such a surface is in view, the picture is [copied once a frame](../../graphics/materials.md#materials-that-show-the-scene-behind-them), at every quality level. The memory for it is taken as soon as the scene holds such a material, in view or not.

### In Post-Process materials

- Connect it to [**Post-Process Output**](post-process-output.md) to keep the original image.
