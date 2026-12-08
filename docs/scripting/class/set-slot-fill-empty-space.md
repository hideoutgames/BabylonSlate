---
node: scene-layer.setSlotFillEmptySpace
---

# Set Slot Fill Empty Space

Sets whether a Scene Layer actor or 2D component in a Wrap Box takes a share of the space left on its line.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | Object Reference | A Scene Layer actor or a 2D component. Left unconnected the pin shows **Self** and uses the object running the graph. |
| Fill Empty Space | Boolean | On shares the space left at the end of the line with the other elements set to it. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- Only a [2D Wrap Box](../../components/2d-wrap-box.md) reads **Fill Empty Space**; other parents keep it for when the element moves into one. See [Elements inside elements](../../scenes/scene-layers.md#elements-inside-elements).
- The layer is laid out again on the next frame. If **Target** is empty when the node runs, nothing happens and an error is logged.
