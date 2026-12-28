---
component: 2DOverlayBoxComponent
---

# 2D Overlay Box

Layers its children in the same area, with alignment placing each one.

## Add it

Select an actor in a Scene Layer, then choose **Add Component > Layout > 2D Overlay Box**. You can also place a ready-made actor from **Place Actors > Layout > 2D Overlay Box**.

The box arranges its actor's child actors and any components attached beneath it.

## Settings

| Setting | Description |
| --- | --- |
| Width Mode, Height Mode | Fixed uses Width or Height. Content fits the size of the largest child. Default Fixed. To fill its parent, set **Fill** in the box's own Slot rows. |
| Width, Height | Size of the box in pixels. Shown when the mode is Fixed. Default 400. |
| Content Padding | Space between the box edge and its children, in pixels. Default 0. |
| Clipping | **Inherit**, **Allow Overflow** or **Clip**: whether children that run past the box are drawn there. Clip cuts them off at the box's rectangle. Default Inherit ([Clipping](../scenes/scene-layers.md#clipping)). |
| Opacity | Fades the box and everything it holds, from 0 (invisible) to 1 (default): each element inside draws at its own Opacity times this ([Opacity](../scenes/scene-layers.md#opacity)). |

## Notes

- Scene Layers only.
- Use it for backgrounds with content on top, badges on corners, or any stack of elements that share one area.
- Each child sits at the box's top-left by default; its Slot rows set its alignment and Padding ([Elements inside elements](../scenes/scene-layers.md#elements-inside-elements)).
- Boxes can be nested. Animate the size with [Tween Layout Size](../scripting/class/tween-layout-size.md) when the mode is Fixed.

## Related

- [Scene Layers](../scenes/scene-layers.md)
- [2D Vertical Box](2d-vertical-box.md)
- [2D Horizontal Box](2d-horizontal-box.md)
