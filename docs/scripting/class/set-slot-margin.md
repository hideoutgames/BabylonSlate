---
node: scene-layer.setSlotMargin
---

# Set Slot Margin

Sets the space a Scene Layer actor or 2D component keeps from the edges of its cell.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | Object Reference | A Scene Layer actor or a 2D component. Left unconnected the pin shows **Self** and uses the object running the graph. |
| Margin | Vector4 | Left (x), Top (y), Right (z) and Bottom (w), in layer units. Negative values count as 0. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- See [Elements inside elements](../../scenes/scene-layers.md#elements-inside-elements).
- The layer is laid out again on the next frame. If **Target** is empty when the node runs, nothing happens and an error is logged.
