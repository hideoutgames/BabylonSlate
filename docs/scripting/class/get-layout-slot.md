---
node: scene-layer.getLayoutSlot
---

# Get Layout Slot

Returns the slot that places a Scene Layer actor or 2D component in its parent.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Target | Object Reference | A Scene Layer actor or a 2D component. Left unconnected the pin shows **Self** and uses the object running the graph. |

## Outputs

| Pin | Type |
| --- | --- |
| Horizontal Alignment | String |
| Vertical Alignment | String |
| Padding | Vector4 |
| Size | String |
| Fill Weight | Float |
| Fill Empty Space | Bool |
| Row | Int |
| Column | Int |
| Row Span | Int |
| Column Span | Int |
| Slot Name | String |

## Notes

- Alignments read `left`, `center`, `right` or `fill` and `top`, `center`, `bottom` or `fill`; **Size** reads `auto` or `fill`.
- **Padding** is the space kept around the element inside its cell: Left (x), Top (y), Right (z) and Bottom (w), in pixels.
- **Row** and **Column** count from 0; **Row Span** and **Column Span** read 1 unless set. A Uniform Grid reads the cell, a Grid Panel the cell and spans, and a Wrap Box **Fill Empty Space**. Under any other parent they read 0, 1 and off, though a value set by [Set Slot Cell](set-slot-cell.md) or [Set Slot Fill Empty Space](set-slot-fill-empty-space.md) is kept for when the element moves.
- **Size** and **Fill Weight** read `auto` and 1 except in a Vertical, Horizontal or Scroll Box, though a value set by [Set Slot Size](set-slot-size.md) is kept for when the element moves into one.
- A value the element does not set reads as its parent's default: Fill and Fill in most containers (**Size** Auto in a stack), Left and Top in an Overlay Box, Named Slot and Uniform Grid, Center and Center in a button, form control, Scale Box, Mask Panel or virtualized collection. See [Elements inside elements](../../scenes/scene-layers.md#elements-inside-elements).
- **Slot Name** is the [2D Named Slot](../../components/2d-named-slot.md) of its parent actor a Scene Layer actor asks to go into, empty for Default. A 2D component reads it empty.
- An object that is not a Scene Layer actor or a 2D component reads the values of an element that sets none.
