---
component: 2DScrollBoxComponent
---

# 2D Scroll Box

A box that clips its content to a window and lets the player scroll it.

## Add it

Select an actor in a Scene Layer, then choose **Add Component > Layout > 2D Scroll Box**. You can also place a ready-made actor from **Place Actors > Layout > 2D Scroll Box**.

Add the content as child actors or child components of the box. It stacks them along the Scroll Axis, like a Vertical or Horizontal Box, and content larger than the window scrolls. A 2D Vertical, Horizontal or Wrap Box you put inside grows with its children along the Scroll Axis, so it runs past the window and scrolls: **Place Actors**, **Place** in the **Assets** window and **Add Component** set both modes of a Vertical or Horizontal Box to **Content**, and of a Wrap Box the **Height Mode** (Vertical), **Width Mode** (Horizontal) or both (Both), so it keeps its size on the other axis, and **Wrap With** makes a box that is its content both ways. A box you drag into the Scroll Box in the **Outliner** keeps its settings: one with **Height Mode** Fixed stays as tall as its **Height** however many children it holds, so set it to **Content** to let it scroll.

## Settings

| Setting | Description |
| --- | --- |
| Width Mode, Height Mode | Fixed uses Width or Height. Content fits the size of the children. Default Fixed. Only the mode across the **Scroll Axis** shows: along it the window is always its Width or Height. To fill its parent, set **Fill** in the box's own Slot rows. |
| Width, Height | Size of the window in pixels. Shown along the **Scroll Axis**, and across it when the mode is Fixed. Default 400. |
| Gap | Space between children along the Scroll Axis, in pixels. Default 0. |
| Content Padding | Space between the window edge and the content, in pixels. Default 0. |
| Scroll Axis | Vertical, Horizontal or Both. Default Vertical. |
| Scroll X, Scroll Y | Current scroll offset, in pixels. Limited to the scrollable range. |
| Opacity | Fades the box and everything it holds, from 0 (invisible) to 1 (default): each element inside draws at its own Opacity times this ([Opacity](../scenes/scene-layers.md#opacity)). |

## Notes

- Scene Layers only.
- Players scroll with the mouse wheel (hold <kbd>Shift</kbd> to scroll sideways) or by dragging with touch, pen or the left mouse button.
- A drag starts scrolling once it has moved 8 pixels. A shorter press still clicks the button underneath it; a drag that starts scrolling cancels that press: On Press End fires and On Click does not.
- With one scroll box inside another, the wheel or a drag scrolls the innermost one that can still move that way. Dragging up on a horizontal strip scrolls the page around it, and so does the wheel once a list on the page is at its end.
- An element whose Hit Test is Block, such as a dialog over the box, keeps the wheel and drags from the boxes behind it. What the box itself holds never does.
- A box whose content fits does not scroll. With no other box to scroll there, a drag leaves the press to the button under it.
- Clipping applies to drawing and to clicks. Hidden or disabled boxes do not scroll.
- Keyboard and gamepad focus scrolls an offscreen target into view.
- Animate the offset with [Tween Scroll Offset](../scripting/class/tween-scroll-offset.md), or resize the window with [Tween Layout Size](../scripting/class/tween-layout-size.md).
- It always clips, so it has no **Clipping** row, and a panel or box set to **Inherit** inside it clips its own children too ([Clipping](../scenes/scene-layers.md#clipping)).

## Related

- [Scene Layers](../scenes/scene-layers.md)
- [2D Vertical Box](2d-vertical-box.md)
- [2D Virtualized List](2d-virtualized-list.md)
