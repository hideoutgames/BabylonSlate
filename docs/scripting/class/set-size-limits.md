---
node: scene-layer.setSizeLimits
---

# Set Size Limits

Sets the smallest and largest size a Scene Layer actor or 2D component may take.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | Object Reference | A Scene Layer actor or a 2D component. Left unconnected the pin shows **Self** and uses the object running the graph. |
| Min Width | Float | Pixels; a negative value clears the limit. Defaults to -1. |
| Max Width | Float | Pixels; a negative value clears the limit. Defaults to -1. |
| Min Height | Float | Pixels; a negative value clears the limit. Defaults to -1. |
| Max Height | Float | Pixels; a negative value clears the limit. Defaults to -1. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- The limits apply to the size the element asks for and the size its parent gives it: Max wins over Fill, and Min wins over Max. See [Elements inside elements](../../scenes/scene-layers.md#elements-inside-elements).
- The layer is laid out again on the next frame. If **Target** is empty when the node runs, nothing happens and an error is logged.
