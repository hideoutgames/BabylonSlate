---
component: 2DHorizontalBoxComponent
---

# 2D Horizontal Box

Lines up its children from left to right.

## Add it

Select an actor in a Scene Layer, then choose **Add Component > Layout > 2D Horizontal Box**. You can also place a ready-made actor from **Place Actors > Layout > 2D Horizontal Box**.

The box arranges its actor's child actors and any components attached beneath it, in Outliner order.

## Settings

| Setting | Description |
| --- | --- |
| Width Mode, Height Mode | Fixed uses Width or Height. Content fits the size of the children. A box you add inside another element starts with both on Content; any other starts Fixed. To fill its parent, set **Fill** in the box's own Slot rows. |
| Width, Height | Size of the box in pixels. Shown when the mode is Fixed. Default 400. |
| Gap | Space between children, in pixels. Default 0. |
| Content Padding | Space between the box edge and its children, in pixels. Default 0. |
| Clipping | **Inherit**, **Allow Overflow** or **Clip**: whether children that run past the box are drawn there. Clip cuts them off at the box's rectangle. Default Inherit ([Clipping](../scenes/scene-layers.md#clipping)). |
| Opacity | Fades the box and everything it holds, from 0 (invisible) to 1 (default): each element inside draws at its own Opacity times this ([Opacity](../scenes/scene-layers.md#opacity)). |

## Notes

- Scene Layers only.
- The box sets its children's positions; reorder them in the Outliner. Each child has a **Size** (Auto or Fill), a **Fill Weight**, alignments and Padding in its Slot rows ([Elements inside elements](../scenes/scene-layers.md#elements-inside-elements)). By default children fill the box's height and take the width they ask for.
- A child whose Size is **Fill** shares the width the other children leave, divided by Fill Weight. In a box sized to its content, Fill children take the size they ask for.
- Collapsed children take no space; Hidden ones keep theirs ([Visibility](../scenes/scene-layers.md#visibility)).
- Boxes can be nested. Animate the size with [Tween Layout Size](../scripting/class/tween-layout-size.md) when the mode is Fixed.

## Related

- [Scene Layers](../scenes/scene-layers.md)
- [2D Vertical Box](2d-vertical-box.md)
- [2D Spacer](2d-spacer.md)
