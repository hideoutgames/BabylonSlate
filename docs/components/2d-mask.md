---
component: 2DMaskComponent
---

# 2D Mask

Clips an actor and everything under it to a rectangle, without affecting layout.

## Add it

Select an actor in a Scene Layer, then choose **Add Component > Clip and Repeat > 2D Mask**. You can also place a ready-made actor from **Place Actors > Clip and Repeat > 2D Mask**.

Put it on the actor whose visuals you want to clip. Or add it to an empty child actor to clip that child's parent.

## Settings

| Setting | Description |
| --- | --- |
| Width | Width of the visible rectangle, in pixels at a scale of 1. Default 400. |
| Height | Height of the visible rectangle, in pixels at a scale of 1. Default 400. |

## Notes

- Scene Layers only.
- The rectangle is centred on the mask. Anything outside it, on the owning actor, its other components and its child actors, is not drawn and cannot be clicked.
- The mask takes no layout slot and does not move or resize anything it clips. It does not clip siblings of the owning actor.
- Masks combine with other clips, such as those of a scroll box, and only the overlap shows.
- The actor's scale scales the rectangle. Setting the **Size** of a 2D Material, Texture or Panel sets its scale: at 300 pixels wide (scale 3), a mask Width of 50 shows 150 pixels.
- A mask that is Hidden or Collapsed ([Visibility](../scenes/scene-layers.md#visibility)), by itself or by the child actor that holds it, does nothing.
- To arrange children and clip them in one step, use a [2D Mask Panel](2d-mask-panel.md).
- A panel or box set to **Inherit** for [Clipping](../scenes/scene-layers.md#clipping) inside the actor it masks clips its own children.

## Related

- [Scene Layers](../scenes/scene-layers.md)
- [2D Mask Panel](2d-mask-panel.md)
- [2D Scroll Box](2d-scroll-box.md)
