---
component: 2DMaskPanelComponent
---

# 2D Mask Panel

A box that clips everything inside it to its own rectangle.

## Add it

Select an actor in a Scene Layer, then choose **Add Component > Clip and Repeat > 2D Mask Panel**. You can also place a ready-made actor from **Place Actors > Clip and Repeat > 2D Mask Panel**.

The panel arranges its actor's child actors and any components attached beneath it. Parts that stick out of the panel are cut off.

## Settings

| Setting | Description |
| --- | --- |
| Width Mode, Height Mode | Fixed uses Width or Height. Content fits the size of the largest child. Default Fixed. To fill its parent, set **Fill** in its own Slot rows. |
| Width, Height | Size of the panel in pixels. Shown when the mode is Fixed. Default 400. |
| Content Padding | Space between the panel edge and its children, in pixels. Default 0. The clipped area is inside this padding. |
| Opacity | Fades the panel and everything it holds, from 0 (invisible) to 1 (default): each element inside draws at its own Opacity times this ([Opacity](../scenes/scene-layers.md#opacity)). |

## Notes

- Scene Layers only.
- Children share one area like those of a [2D Overlay Box](2d-overlay-box.md). The clip applies to drawing and to clicks.
- Clips from nested panels and scroll boxes combine, and only the overlap shows.
- Use it to reveal a bar as it fills, wipe an image in, or crop content. Animate the size with [Tween Layout Size](../scripting/class/tween-layout-size.md) when the mode is Fixed.
- To clip an actor's own visuals without changing any layout, use a [2D Mask](2d-mask.md).
- It always clips, so it has no **Clipping** row, and a panel or box set to **Inherit** inside it clips its own children too ([Clipping](../scenes/scene-layers.md#clipping)).

## Related

- [Scene Layers](../scenes/scene-layers.md)
- [2D Mask](2d-mask.md)
- [2D Scroll Box](2d-scroll-box.md)
- [2D Overlay Box](2d-overlay-box.md)
