---
node: scalability.setPostProcessingQuality
---

# Set Post Processing Quality

Scales the resolution of post-process passes that allow scalable resolution, and sets the Anti-Aliasing Quality.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Exec | Exec |  |
| Settings | PostProcessingQuality | Every field of the structure is applied. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Then | Exec |  |
| Result | ScalabilityResult | Outcome of the request. It stays pending until the renderer confirms the change. |

## Notes

- Resolution scale runs from 0.25 to 1. Only passes with **Scalable Resolution** turned on are affected.
- **Anti Aliasing Quality** sets how much the project's Anti-Aliasing Method may cost; see [Set Anti-Aliasing Quality](set-anti-aliasing-quality.md).
- Whether each effect is enabled, and the Anti-Aliasing Method, do not change.
