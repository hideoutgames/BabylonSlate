---
component: 2DAnchorComponent
---

# 2D Anchor

Anchors a Scene Layer actor to a point on the layer and offsets it from its placed position.

## Add it

Select an actor in a Scene Layer, then choose **Add Component > Helpers > 2D Anchor**. You can also place a ready-made helper from **Place Actors > Helpers > 2D Anchor**.

## Settings

| Setting | Description |
| --- | --- |
| Anchor | The layer point the actor is anchored to, picked on a grid of nine points laid out as they sit on the layer: Top Left, Top Center, Top Right, Center Left, Center, Center Right, Bottom Left, Bottom Center or Bottom Right. Hover a point, or move to it with the arrow keys, to see its name. Default Center. |
| Offset X | Shifts the actor sideways from its placed position, in pixels. Default 0. |
| Offset Y | Shifts the actor up (positive) or down from its placed position, in pixels. Default 0. |

## Notes

- Scene Layers only.
- Offsets are pixels: Haptic divides them by **Pixels Per Unit** (**Project Settings > Game > 2D**, default 100) to get layer units, as for the Scene Layer's canvas ([Canvas size and scaling](../scenes/scene-layers.md#canvas-size-and-scaling)).
- When the screen is wider or taller than the canvas, the anchor point moves to that screen edge or corner and the actor keeps its distance from it, at its original size.
- On a **Desired** canvas, or a **Custom** canvas at **True Pixel Size**, the canvas is all the layer shows, so anchors leave actors where they are.
- Anchors use the layer's default view. When a script moves, turns or zooms the [layer camera](../scenes/scene-layers.md#move-the-layer-camera), anchored actors move with the rest of the layer.
- An actor that holds only a 2D Anchor is an anchor helper. It has no position of its own, no Transform and no visual, and it anchors its parent actor. A helper with no parent does nothing.
- When an actor and one of its ancestors both have an anchor, the topmost anchor applies and the rest of the branch follows it.
- Animate the offset with [Tween Anchor Offset](../scripting/class/tween-anchor-offset.md).

## Related

- [Scene Layers](../scenes/scene-layers.md)
- [Scene Layer](../assets/scene-layer.md)
