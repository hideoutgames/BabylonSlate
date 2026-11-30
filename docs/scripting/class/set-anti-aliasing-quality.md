---
node: scalability.setAntiAliasingQuality
---

# Set Anti-Aliasing Quality

Sets how much the project's anti-aliasing may cost for the current session: **Low**, **Medium** or **High**.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Exec | Exec |  |
| Quality | Anti Aliasing Quality | `low`, `medium` or `high`. Default `high`. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Then | Exec |  |
| Result | ScalabilityResult | Outcome of the request. It stays pending until the renderer confirms the change. |

## Notes

- It sets **Anti-Aliasing Quality** in the **Post Processing** quality group. With the project's **Anti-Aliasing Method** at **MSAA**, **Low** draws FXAA, **Medium** MSAA 2x and **High** MSAA 4x. With **FXAA** or **Off**, quality has no effect; see [Anti-aliasing](../../graphics/post-processing.md#anti-aliasing).
- To change the technique, use [Set Anti-Aliasing Method](set-anti-aliasing-method.md).
- The renderer prepares the replacement before it confirms the request, so **Result** is pending at first, and the view keeps its last image for a moment.
- Applying a quality level (for example with [Set Scalability Preset](set-scalability-preset.md)) sets Anti-Aliasing Quality to that level's.
