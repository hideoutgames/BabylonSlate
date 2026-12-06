---
component: 2DSpacerComponent
---

# 2D Spacer

Adds empty space inside a box: its own size, or a share of what is left when its Slot Size is Fill.

## Add it

Select an actor in a Scene Layer, then choose **Add Component > Overlay > 2D Spacer**. You can also place a ready-made actor from **Place Actors > Overlay > 2D Spacer**. Put it between the elements it should separate, inside a 2D Vertical Box or 2D Horizontal Box.

## Settings

| Setting | Description |
| --- | --- |
| Width, Height | Size in layer units. Default 1. |

## Notes

- Scene Layers only.
- Set its **Size** to **Fill** in its Slot rows and it takes whatever room the other children leave, so it pushes them apart. Two Fill spacers with equal **Fill Weight** centre the elements between them.
- It draws nothing.

## Related

- [Scene Layers](../scenes/scene-layers.md)
- [2D Vertical Box](2d-vertical-box.md)
- [2D Horizontal Box](2d-horizontal-box.md)
