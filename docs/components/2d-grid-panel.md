---
component: 2DGridPanelComponent
---

# 2D Grid Panel

Places its children in rows and columns that size to their content or share the space, and lets a child span several.

## Add it

Select an actor in a Scene Layer, then choose **Add Component > Layout > 2D Grid Panel**. You can also place a ready-made actor from **Place Actors > Layout > 2D Grid Panel**.

The box arranges its actor's child actors and any components attached beneath it.

## Settings

| Setting | Description |
| --- | --- |
| Width Mode, Height Mode | Fixed uses Width or Height. Content fits the rows and columns to the children. Default Fixed. To fill its parent, set **Fill** in the box's own Slot rows. |
| Width, Height | Size of the grid in pixels. Shown when the mode is Fixed. Default 400. |
| Content Padding | Space between the grid edge and its cells, in pixels. Default 0. |
| Column Fill, Row Fill | One weight per column or row, in order. **0** sizes it to its content (Auto). A larger value shares the space the Auto columns or rows leave, by weight. Columns and rows not in the list are Auto. **Add Column** and **Add Row** add one at weight 1. |
| Clipping | **Inherit**, **Allow Overflow** or **Clip**: whether children that run past the grid are drawn there. Default Inherit ([Clipping](../scenes/scene-layers.md#clipping)). |
| Opacity | Fades the grid and everything it holds, from 0 (invisible) to 1 (default): each element inside draws at its own Opacity times this ([Opacity](../scenes/scene-layers.md#opacity)). |

## Notes

- Scene Layers only.
- Each child's **Row** and **Column** Slot rows pick its cell, counted from 0, and **Row Span** and **Column Span** how many cells it covers. Default 1.
- An Auto column is as wide as its widest child. A child spanning several columns that needs more room widens the Auto columns it covers, or all of them when none is Auto.
- With Width Mode Content, Fill columns take their content's size. The same goes for rows.
- Children in the same cell overlap.
- Dropping an actor on the grid in the **Outliner** puts it in the next free cell.
- Each child fills its cell by default; its Slot rows set its alignment and Padding ([Elements inside elements](../scenes/scene-layers.md#elements-inside-elements)).

## Related

- [Scene Layers](../scenes/scene-layers.md)
- [2D Uniform Grid](2d-uniform-grid.md)
- [2D Vertical Box](2d-vertical-box.md)
