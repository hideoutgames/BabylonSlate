---
component: 2DWrapBoxComponent
---

# 2D Wrap Box

Lines up its children and starts a new line when one does not fit.

## Add it

Select an actor in a Scene Layer, then choose **Add Component > Layout > 2D Wrap Box**. You can also place a ready-made actor from **Place Actors > Layout > 2D Wrap Box**.

The box arranges its actor's child actors and any components attached beneath it, in Outliner order.

## Settings

| Setting | Description |
| --- | --- |
| Width Mode, Height Mode | Fixed uses Width or Height. Content fits the size of the lines. Default Fixed. To fill its parent, set **Fill** in the box's own Slot rows. |
| Width, Height | Size of the box in pixels. Shown when the mode is Fixed. Default 400. |
| Orientation | **Horizontal** fills lines from left to right, top to bottom. **Vertical** fills columns from top to bottom, left to right. Default Horizontal. |
| Gap | Space between children on a line, in pixels. Default 0. |
| Line Gap | Space between lines, in pixels. Default 0. |
| Wrap Size | The line length to wrap at, in pixels. Empty, the default, wraps at the box's own width (or height when Vertical). |
| Content Padding | Space between the box edge and its children, in pixels. Default 0. |
| Clipping | **Inherit**, **Allow Overflow** or **Clip**: whether children that run past the box are drawn there. Default Inherit ([Clipping](../scenes/scene-layers.md#clipping)). |
| Opacity | Fades the box and everything it holds, from 0 (invisible) to 1 (default): each element inside draws at its own Opacity times this ([Opacity](../scenes/scene-layers.md#opacity)). |

## Notes

- Scene Layers only.
- A child too long for any line sits alone on its own line.
- A child with **Fill Empty Space** in its Slot rows shares the space left at the end of its line.
- A line is as tall as its tallest child; children fill that height by default. Set a child's Vertical Alignment to place it inside the line instead.
- With Height Mode Content, the box grows by a line as text or children wrap.
- Collapsed children take no space; Hidden ones keep theirs ([Visibility](../scenes/scene-layers.md#visibility)).

## Related

- [Scene Layers](../scenes/scene-layers.md)
- [2D Horizontal Box](2d-horizontal-box.md)
- [2D Uniform Grid](2d-uniform-grid.md)
