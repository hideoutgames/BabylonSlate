---
node: scalability.getEffective
---

# Get Effective Scalability

Returns the quality settings you requested and the ones the renderer is using.

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Settings | ScalabilitySnapshot | The requested and effective settings, plus the result of the latest request. |
| Ready | Bool | True once the renderer has confirmed settings at least once. |
| Vignette Color | Color | The vignette color currently in effect. |
| Cel Outline Color | Color | The CEL outline color currently in effect. |

## Notes

- **Ready** is false until the renderer has confirmed its first frame, and outside a running game.
- An effect the renderer left out because the view ran out of graphics memory reads as off in the effective settings. The result is then clamped, and its message names the effect.
- Until a new request is confirmed, the effective settings keep their last confirmed values.
