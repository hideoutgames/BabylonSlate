---
node: scalability.setShadowAppearance
---

# Set Shadow Appearance

Overrides the project's shadow filter, contact hardening, bias and distance fade for the current session.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Exec | Exec |  |
| Settings | ShadowAppearance | Every field of the structure is applied. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Then | Exec |  |
| Result | ScalabilityResult | Outcome of the request. It stays pending until the renderer confirms the change. |

## Notes

- The structure holds **Filter**, **Softness** (Contact Hardening Size), **Auto Bias**, **Depth Bias**, **Normal Bias** and **Fade Fraction** (Shadow Distance Fade): the project's shadow settings in **Project Settings > Rendering > Shadows**. See [Shadow settings](../../graphics/shadows.md#shadow-settings).
- The session's values win over a Scene's Shadows overrides, which win over the project's.
- Quality levels never change them, and they never make **Shadows Quality** **Custom**. [Reset Scalability To Defaults](reset-scalability-to-defaults.md) returns to the Scene's or the project's values.
- Changing **Filter** between PCF and Contact Hardening recompiles lit Materials once.
- To change what shadows cost (map sizes, distance, filter quality), use [Set Shadow Quality](set-shadow-quality.md).
