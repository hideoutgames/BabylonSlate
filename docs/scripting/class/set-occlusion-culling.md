---
node: scalability.setOcclusionCulling
---

# Set Occlusion Culling

Overrides the project's **Occlusion Culling** for the current session.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Exec | Exec |  |
| Enabled | Boolean | Whether objects hidden behind solid shapes are skipped. Default on. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Then | Exec |  |
| Result | ScalabilityResult | Outcome of the request. It stays pending until the renderer confirms the change. |

## Notes

- See [Occlusion culling](../../graphics/index.md#occlusion-culling) for what is skipped.
- Quality levels never change it: [Set Scalability Preset](set-scalability-preset.md) leaves it as it is.
- [Reset Scalability To Defaults](reset-scalability-to-defaults.md) returns to the project's setting.
