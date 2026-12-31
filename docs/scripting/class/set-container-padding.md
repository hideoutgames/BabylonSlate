---
node: scene-layer.setContainerPadding
---

# Set Container Padding

Sets the space a Scene Layer actor or 2D component keeps between its edges and its children.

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

- It sets the element's **Content Padding**; on a layout box, or an actor whose children a layout box at its top places, the box's own. An actor and the panel, button, texture or material at its top share one Content Padding, so setting it on either sets both. To set the space kept around the element in its own cell, use [Set Slot Padding](set-slot-padding.md). See [Elements inside elements](../../scenes/scene-layers.md#elements-inside-elements).
- The layer is laid out again on the next frame. If **Target** is empty when the node runs, nothing happens and an error is logged.
