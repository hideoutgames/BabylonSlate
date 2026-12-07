---
node: scene-layer.setSlotPadding
---

# Set Slot Padding

Sets the space a Scene Layer actor or 2D component keeps around itself inside its cell.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | Object Reference | A Scene Layer actor or a 2D component. Left unconnected the pin shows **Self** and uses the object running the graph. |
| Padding | Vector4 | Left (x), Top (y), Right (z) and Bottom (w), in pixels. Negative values count as 0. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- This is the slot's Padding, around the element. [Set Container Padding](set-container-padding.md) sets the space an element keeps between its own edges and its children. See [Elements inside elements](../../scenes/scene-layers.md#elements-inside-elements).
- The layer is laid out again on the next frame. If **Target** is empty when the node runs, nothing happens and an error is logged.
