---
node: scene-layer.setSlotCell
---

# Set Slot Cell

Sets the grid cell a Scene Layer actor or 2D component takes, and how many rows and columns it covers.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | Object Reference | A Scene Layer actor or a 2D component. Left unconnected the pin shows **Self** and uses the object running the graph. |
| Row | Integer | The cell's row, counted from 0. |
| Column | Integer | The cell's column, counted from 0. |
| Row Span | Integer | How many rows the element covers, from 1. |
| Column Span | Integer | How many columns the element covers, from 1. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- A [2D Uniform Grid](../../components/2d-uniform-grid.md) reads **Row** and **Column**; a [2D Grid Panel](../../components/2d-grid-panel.md) also reads the spans. Other parents keep them for when the element moves into a grid. See [Elements inside elements](../../scenes/scene-layers.md#elements-inside-elements).
- A negative Row or Column, or a span below 1, leaves that value as it was.
- The layer is laid out again on the next frame. If **Target** is empty when the node runs, nothing happens and an error is logged.
