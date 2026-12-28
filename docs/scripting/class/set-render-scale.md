---
node: scalability.setRenderScale
---

# Set Render Scale

Sets the render scale of the 3D world.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Exec | Exec |  |
| Scale | Float | Defaults to 1. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Then | Exec |  |
| Result | ScalabilityResult | Outcome of the request. It stays pending until the renderer confirms the change. |

## Notes

- Scale runs from 0.25 to 1, where 1 renders at full resolution. Values outside that range are clamped.
- Scales the world only. [Scene Layers](../../scenes/scene-layers.md) keep full resolution.
- While the world draws as [Pixel Art](../../graphics/pixel-art.md), the scale does not size the picture. It only limits **Pixel Art Samples**.
- Applies to the current session only and does not change project settings.
