---
node: scalability.setEffects
---

# Set Rendering Effects

Sets the color pipeline, tone mapping, exposure, contrast, bloom and vignette. Anti-aliasing is set with [Set Anti-Aliasing Method](set-anti-aliasing-method.md) and [Set Anti-Aliasing Quality](set-anti-aliasing-quality.md).

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Exec | Exec |  |
| Settings | RenderEffects | Every field of the structure is applied. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Then | Exec |  |
| Result | ScalabilityResult | Outcome of the request. It stays pending until the renderer confirms the change. |

## Notes

- Applies to the current session only and does not change project settings.
