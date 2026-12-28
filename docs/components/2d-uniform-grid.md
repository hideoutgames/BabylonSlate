---
component: 2DUniformGridComponent
---

# 2D Uniform Grid

Places its children in rows and columns of equal cells.

## Add it

Select an actor in a Scene Layer, then choose **Add Component > Layout > 2D Uniform Grid**. You can also place a ready-made actor from **Place Actors > Layout > 2D Uniform Grid**.

The box arranges its actor's child actors and any components attached beneath it.

## Settings

| Setting | Description |
| --- | --- |
| Width Mode, Height Mode | Fixed uses Width or Height. Content fits the cells to the largest child. Default Fixed. To fill its parent, set **Fill** in the box's own Slot rows. |
| Width, Height | Size of the grid in pixels. Shown when the mode is Fixed. Default 400. |
| Content Padding | Space between the grid edge and its cells, in pixels. Default 0. |
| Min Desired Slot Width, Min Desired Slot Height | The smallest size a cell asks for, in pixels. Default 0. |
| Slot Padding | Space kept inside every cell, in pixels: Left, Top, Right, Bottom. Default 0. |
| Clipping | **Inherit**, **Allow Overflow** or **Clip**: whether children that run past the grid are drawn there. Default Inherit ([Clipping](../scenes/scene-layers.md#clipping)). |
| Opacity | Fades the grid and everything it holds, from 0 (invisible) to 1 (default): each element inside draws at its own Opacity times this ([Opacity](../scenes/scene-layers.md#opacity)). |

## Notes

- Scene Layers only.
- Each child's **Row** and **Column** Slot rows pick its cell, counted from 0. The grid has as many rows and columns as its children use.
- Every cell has the same size: the grid's space divided evenly, or, sized to its content, the largest child.
- Children in the same cell overlap.
- Dropping an actor on the grid in the **Outliner** puts it in the next free cell.
- Each child sits at its cell's top-left by default; its Slot rows set its alignment and Padding ([Elements inside elements](../scenes/scene-layers.md#elements-inside-elements)).

## Related

- [Scene Layers](../scenes/scene-layers.md)
- [2D Grid Panel](2d-grid-panel.md)
- [2D Wrap Box](2d-wrap-box.md)
