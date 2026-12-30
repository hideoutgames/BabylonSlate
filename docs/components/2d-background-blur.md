---
component: 2DBackgroundBlurComponent
---

# 2D Background Blur

Blurs whatever is already drawn behind its rectangle on a Scene Layer, for frosted-glass panels, menus over a blurred game and soft backdrops behind text. Its child actors draw sharp on top of it.

## Add it

Select an actor in a Scene Layer, then choose **Add Component > Helpers > 2D Background Blur**. You can also place a ready-made actor from **Place Actors > Helpers > 2D Background Blur**.

## Settings

| Setting | Description |
| --- | --- |
| Blur Strength | How far the blur spreads, from 0 (no blur) to 100. Default 10. It is measured in the layer's design pixels, so the blur looks the same on every screen size and resolution. |
| Tint | A color multiplied into the blurred picture. Default white. |
| Opacity | How much of the blurred picture covers what is behind, from 0 (none) to 1 (default). A faded container fades the blur with it, and child actors fade with this ([Opacity](../scenes/scene-layers.md#opacity)). |
| Corner Radius | Rounds the rectangle's corners, in layer units (pixels). Default 0 (square). The rounded edge is not smoothed. |
| Hit Test | Whether taps hit the rectangle. Ignore (default) lets them pass through. Block takes the tap and stops it. Pass Through takes it and lets it continue to what is behind. |

## What it blurs

It blurs everything drawn before it, in the order Scene Layers draw:

- The 3D world, or the 2D scene.
- Lower Scene Layers.
- Earlier elements of its own layer: earlier root actors, earlier components and the actors it sits inside.

Everything drawn after it draws sharp over it: its own children, later actors and higher layers. Put the content you want sharp, such as a label, inside it: select the blur's actor and use **Place Actors**, which places into it (its title reads **Place In** and the actor's name). A child fills the blur by default.

## Notes

- Scene Layers only.
- There is no size setting. At the top of the layer the rectangle is 100 pixels across until you resize it with the box around the actor in the viewport. It is a container like a [2D Panel](2d-panel.md): placed inside another element it has no size of its own and is its children plus its **Content Padding**, and **Size Limits**, a Fill alignment or a [2D Size Box](2d-size-box.md) give it a fixed size; free, **Size to Content** in the **Layout** section of its card fits it around its children.
- The blurred area follows rotation, [Render Transform](../scenes/scene-layers.md#render-transform), the layer's camera and its scaling, and is clipped like any other element ([Clipping](../scenes/scene-layers.md#clipping)).
- Overlapping blurs stack: a later blur blurs an earlier one along with everything else behind it.
- **Blur Strength**, **Opacity** and **Tint** are variables for graphs, and a change shows on the next frame in Play. Animate Opacity and Tint with [Tween 2D Opacity](../scripting/class/tween-2d-opacity.md) and [Tween 2D Tint](../scripting/class/tween-2d-tint.md).
- Each blur on screen costs a few small extra drawing passes every frame. A layer without one costs nothing extra.

## Where it cannot blur

In these cases the rectangle draws tinted but not blurred:

- **Blur Strength** is 0.
- The device has only WebGL 1.
- The device has no graphics memory left for the blur.

Three cases blur less than the whole picture behind:

- When the Scene Layers have [post-processing](../scenes/scene-layers.md#scene-layer-post-processing) switched on, all layers draw together before they are placed over the world. A blur then sees the layers below it but not the world.
- Inside a [Post-Processing Panel](post-processing-panel.md), a blur sees only what the panel holds.
- In a [Layer Component](layer-component.md) in **World** space, a blur sees only the panel's own content and never the world behind the panel.

## Related

- [Scene Layers](../scenes/scene-layers.md)
- [2D Panel](2d-panel.md)
- [2D Material](2d-material.md)
- [Post-Processing Panel](post-processing-panel.md)
