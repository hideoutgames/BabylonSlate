---
component: 2DTextureComponent
---

# 2D Texture

Draws a Texture as a flat image on a Scene Layer.

## Add it

Select an actor in a Scene Layer, then choose **Add Component > Common > 2D Texture**. You can also place a ready-made actor from **Place Actors > Common > 2D Texture**.

## Settings

| Setting | Description |
| --- | --- |
| Texture | The [Texture](../assets/texture.md) to draw. With none, the component draws a solid square in its Tint. |
| Tint | A colour and alpha multiplied into the image. Default white. |
| Opacity | How opaque the image is, from 0 (invisible) to 1 (default). Child actors fade with it, each at its own Opacity times this ([Opacity](../scenes/scene-layers.md#opacity)). |
| Hit Test | Whether taps hit the image. Ignore (default) lets them pass through. Block takes the tap and stops it. Pass Through takes it and lets it continue to what is behind. |

## Notes

- Scene Layers only.
- There is no size setting. The image is as large as the Texture's pixels, one layer pixel per texel, multiplied by the actor's scale. Resize it with the box around the actor in the viewport. With no Texture it is a 100 × 100 pixel square.
- Placed inside another element it keeps that size, as an Image in Unreal, and its **Size** row sets it; **Size to Content** stays an option that sizes it to its children instead. A [2D Panel](2d-panel.md) or [2D Button](2d-button.md) placed the same way has no size of its own.
- Inside a box, such as a [2D Vertical Box](2d-vertical-box.md), the box places the image, and a **Fill** alignment in its Slot rows stretches it to its cell ([Elements inside elements](../scenes/scene-layers.md#elements-inside-elements)).
- The image is unlit, so lights have no effect on it.
- **Texture**, **Opacity** and **Tint** are also variables for graphs. Setting **Texture** swaps the image. Animate Opacity and Tint with [Tween 2D Opacity](../scripting/class/tween-2d-opacity.md) and [Tween 2D Tint](../scripting/class/tween-2d-tint.md).
- Add a [2D Button](2d-button.md) to the same actor to make the image clickable. Without one, the image receives no click or hover events.
- For an image that stretches without distorting its corners, use a [2D Panel](2d-panel.md).
- **Clipping** in the **Layout** section of its card decides whether child actors that run past its edges are drawn there: **Clip** cuts them off at its rectangle, **Allow Overflow** lets them show, and **Inherit** (default) does what the container holding it does ([Clipping](../scenes/scene-layers.md#clipping)).

## Related

- [Scene Layers](../scenes/scene-layers.md)
- [Texture](../assets/texture.md)
- [2D Material](2d-material.md)
- [2D Panel](2d-panel.md)
