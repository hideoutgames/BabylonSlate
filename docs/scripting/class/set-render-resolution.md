---
node: scalability.setResolution
---

# Set Render Resolution

Locks the rendered output to a fixed width and height, with black bars if needed.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Exec | Exec |  |
| Width | Int | Defaults to 1920. |
| Height | Int | Defaults to 1080. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Then | Exec |  |
| Result | ScalabilityResult | Outcome of the request. It stays pending until the renderer confirms the change. |

## Notes

- Width and Height are in pixels.
- With **Smooth** [Upscaling](../../graphics/index.md#resolution-and-frame-rate), a screen smaller than this size draws the world at the size it shows, not more. **Pixelated** draws every pixel.
- [**Reset Scalability to Defaults**](reset-scalability-to-defaults.md) restores the output size set in the project.
