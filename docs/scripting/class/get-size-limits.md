---
node: scene-layer.getSizeLimits
---

# Get Size Limits

Returns the smallest and largest size a Scene Layer actor or 2D component may take.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Target | Object Reference | A Scene Layer actor or a 2D component. Left unconnected the pin shows **Self** and uses the object running the graph. |

## Outputs

| Pin | Type |
| --- | --- |
| Min Width | Float |
| Max Width | Float |
| Min Height | Float |
| Max Height | Float |

## Notes

- Limits are in layer units; a limit that is not set reads as -1. See [Elements inside elements](../../scenes/scene-layers.md#elements-inside-elements).
