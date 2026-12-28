---
node: scalability.setVignetteColor
---

# Set Vignette Color

Sets the vignette tint color for the current session.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Exec | Exec |  |
| Color | Color | Defaults to 0, 0, 0, 1. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Then | Exec |  |
| Result | ScalabilityResult | Outcome of the request. It stays pending until the renderer confirms the change. |

## Notes

- Whether the vignette is on and its weight are not changed.
