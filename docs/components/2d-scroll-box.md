---
component: 2DScrollBoxComponent
---

# 2D Scroll Box

A box that clips its content to a window and lets the player scroll it.

## Add it

Select an actor in a Scene Layer, then choose **Add Component > Layout > 2D Scroll Box**. You can also place a ready-made actor from **Place Actors > Layout > 2D Scroll Box**.

Add the content as child actors or child components of the box. It stacks them along the Scroll Axis, like a Vertical or Horizontal Box, and content larger than the window scrolls. A box placed inside keeps its own size: a 2D Vertical Box with **Height Mode** Fixed is as tall as its **Height** however many children it holds, so set its **Height Mode** to **Content** to let it grow past the window and scroll.

## Settings

| Setting | Description |
| --- | --- |
| Width Mode, Height Mode | Fixed uses Width or Height. Content fits the size of the children. Default Fixed. To fill its parent, set **Fill** in the box's own Slot rows. |
| Width, Height | Size of the window in pixels. Shown when the mode is Fixed. Default 400. |
| Gap | Space between children along the Scroll Axis, in pixels. |
| Content Padding | Space between the window edge and the content, in pixels. |
| Scroll Axis | Vertical, Horizontal or Both. Default Vertical. |
| Scroll X, Scroll Y | Current scroll offset, in pixels. Limited to the scrollable range. |
| Opacity | Fades the box and everything it holds, from 0 (invisible) to 1 (default): each element inside draws at its own Opacity times this ([Opacity](../scenes/scene-layers.md#opacity)). |

## Notes

- Scene Layers only.
- Players scroll with the mouse wheel (hold <kbd>Shift</kbd> to scroll sideways) or by dragging with touch or pen.
- A touch or pen drag that starts scrolling cancels the button press underneath it: On Press End fires and On Click does not.
- Clipping applies to drawing and to clicks. Hidden or disabled boxes do not scroll.
- Keyboard and gamepad focus scrolls an offscreen target into view.
- Animate the offset with [Tween Scroll Offset](../scripting/class/tween-scroll-offset.md), or resize the window with [Tween Layout Size](../scripting/class/tween-layout-size.md).
- It always clips, so it has no **Clipping** row, and a panel or box set to **Inherit** inside it clips its own children too ([Clipping](../scenes/scene-layers.md#clipping)).

## Related

- [Scene Layers](../scenes/scene-layers.md)
- [2D Vertical Box](2d-vertical-box.md)
- [2D Virtualized List](2d-virtualized-list.md)
