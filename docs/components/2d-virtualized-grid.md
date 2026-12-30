---
component: 2DVirtualizedGridComponent
---

# 2D Virtualized Grid

A scrolling grid of identical items that creates only the items in view.

## Add it

Select an actor in a Scene Layer, then choose **Add Component > Clip and Repeat > 2D Virtualized Grid**. You can also place a ready-made actor from **Place Actors > Clip and Repeat > 2D Virtualized Grid**.

Make a Class whose parent is **Scene Layer Actor** for one item, then pick it as the **Item Class**. Without an Item Class, the grid lays out its own child actors in the same cells and draws only the ones in view.

## Settings

| Setting | Description |
| --- | --- |
| Width, Height | Size of the window in pixels: its items never size it. Default 400. To fill its parent, set **Fill** in its own Slot rows. |
| Gap | Space between items, across and down, in pixels. Default 0. |
| Content Padding | Space between the window edge and the items, in pixels. Default 0. |
| Scroll Axis | Vertical. A grid scrolls only up and down. |
| Scroll X, Scroll Y | Current scroll offset, in pixels. Limited to the scrollable range. |
| Item Class | The **Scene Layer Actor** Class to create for each item. None by default. |
| Item Count | How many items the grid holds, up to 10,000,000. Default 0. |
| Item Width, Item Height | Size of every cell in pixels, 0.1 or more. Default 100. |
| Overscan | Extra rows kept beyond the top and bottom so items are ready before they scroll in. Default 1, up to 64. |
| Columns | Number of columns. 0 fits as many as the window width allows. Default 0. |
| Opacity | Fades the grid and everything it holds, from 0 (invisible) to 1 (default): each element inside draws at its own Opacity times this ([Opacity](../scenes/scene-layers.md#opacity)). |

## Notes

- Scene Layers only.
- Items fill each row from left to right, then continue on the next row.
- Scrolling works like a [2D Scroll Box](2d-scroll-box.md): mouse wheel, or a drag with a finger, a pen or the left mouse button. Content outside the window is clipped for drawing and for clicks.
- Items leaving the visible range are destroyed, and new ones are created as the grid scrolls. Keep item data outside the item actors.
- Each item has a read-only **Item Index** variable. Read it in the item Class to fill the item with the right data.
- The editor viewport shows the items in view, up to 50, with the Item Class's own settings. Clicking one selects the grid. Double-click one, or use the open button beside **Item Class**, to edit the Class ([Nested Classes in the editor](../scenes/scene-layers.md#nested-classes-in-the-editor)).
- Hiding it (Hidden or Collapsed, itself or anything holding it) destroys its items, and showing it creates new ones, so their Event Begin Play runs again.
- Limits: 2,048 live items per grid and 8,192 per Scene Layer. To prevent endless nesting, a grid does not create items of its own actor's Class or of the Class of any actor above it.
- Resize the window with [Tween Layout Size](../scripting/class/tween-layout-size.md), or scroll with [Tween Scroll Offset](../scripting/class/tween-scroll-offset.md).
- It always clips, so it has no **Clipping** row, and a panel or box set to **Inherit** inside it clips its own children too ([Clipping](../scenes/scene-layers.md#clipping)).

## Related

- [Scene Layers](../scenes/scene-layers.md)
- [Class](../assets/class.md)
- [2D Virtualized List](2d-virtualized-list.md)
- [2D Scroll Box](2d-scroll-box.md)
