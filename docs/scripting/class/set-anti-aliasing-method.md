---
node: scalability.setAntiAliasingMethod
---

# Set Anti-Aliasing Method

Overrides the project's **Anti-Aliasing Method** for the current session: **MSAA**, **FXAA** or **Off**.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Exec | Exec |  |
| Method | Anti Aliasing Method | `msaa`, `fxaa` or `off`. Default `msaa`. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Then | Exec |  |
| Result | ScalabilityResult | Outcome of the request. It stays pending until the renderer confirms the change. |

## Notes

- The device's **Anti-Aliasing Quality** still decides what MSAA costs; see [Anti-aliasing](../../graphics/post-processing.md#anti-aliasing).
- Quality levels never change it: [Set Scalability Preset](set-scalability-preset.md) leaves the method as it is.
- [Reset Scalability to Defaults](reset-scalability-to-defaults.md) returns to the project's method.
- With **Upscaling** set to **Pixelated**, the world draws without anti-aliasing whatever the method.
- While the world draws as [Pixel Art](../../graphics/pixel-art.md), it draws without anti-aliasing whatever the method.
- The renderer prepares the replacement before it confirms the request, so **Result** is pending at first.
