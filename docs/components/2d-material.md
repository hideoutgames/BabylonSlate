---
component: 2DMaterialComponent
---

# 2D Material

Draws a Material as a flat square on a Scene Layer, for effects such as gradients, glows and animated shaders.

## Add it

Select an actor in a Scene Layer, then choose **Add Component > Common > 2D Material**. You can also place a ready-made actor from **Place Actors > Common > 2D Material**.

## Settings

| Setting | Description |
| --- | --- |
| Material | The [Material](../assets/material.md) or Material Instance to draw: a [User Interface](../graphics/materials.md#user-interface-materials) Material or an Instance of one. Materials of other domains are not listed, and are not drawn if a script sets one. |
| Tint | A colour and alpha multiplied into the Material's colour and opacity. Default white. |
| Opacity | How opaque the square is, from 0 (invisible) to 1 (default), multiplied into the Material's opacity. Child actors fade with it, each at its own Opacity times this ([Opacity](../scenes/scene-layers.md#opacity)). |
| Hit Test | Whether taps hit the square. Ignore (default) lets them pass through. Block takes the tap and stops it. Pass Through takes it and lets it continue to what is behind. |

## Notes

- Scene Layers only.
- With no Material, or one that is not a User Interface Material, the square draws nothing. It still takes taps by its **Hit Test** and you can select it in the viewport.
- There is no size setting. The square is 100 pixels across until you resize it with the box around the actor in the viewport. Placed inside another element it keeps that size, and its **Size** row sets it; **Size To Content** stays an option that sizes it to its children instead.
- The Material is drawn unlit, so lights have no effect on it.
- The square is one element: [User Interface Input](../scripting/material/user-interface-input.md) gives its size in pixels on screen, and UV 0 to 1 across it.
- **Opacity** and **Tint** are also variables for graphs. Animate them with [Tween 2D Opacity](../scripting/class/tween-2d-opacity.md) and [Tween 2D Tint](../scripting/class/tween-2d-tint.md).
- Add a [2D Button](2d-button.md) to the same actor to make the square clickable.
- **Clipping** in the **Layout** section of its card decides whether child actors that run past its edges are drawn there: **Clip** cuts them off at its rectangle, **Allow Overflow** lets them show, and **Inherit** (default) does what the container holding it does ([Clipping](../scenes/scene-layers.md#clipping)).

## Related

- [Scene Layers](../scenes/scene-layers.md)
- [Materials](../graphics/materials.md)
- [2D Texture](2d-texture.md)
- [2D Panel](2d-panel.md)
