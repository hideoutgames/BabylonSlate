---
node: scalability.setPreset
---

# Set Scalability Preset

Applies a Low, Medium, High or Ultra quality tier to the current session.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Exec | Exec |  |
| Preset | ScalabilityPreset | Defaults to `medium`. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Then | Exec |  |
| Result | ScalabilityResult | Outcome of the request. It stays pending until the renderer confirms the change. |

## Notes

- Sets shadows, resolution, textures, materials, geometry, water, lighting and post-processing together.
- Render mode, CEL outline appearance, artistic effects and the project's own rendering choices (Anti-Aliasing Method, shadow appearance and Occlusion Culling) are left as they are.
- Applies to the current session only and does not change project settings.
