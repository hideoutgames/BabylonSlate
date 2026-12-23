---
component: 2DPanelComponent
---

# 2D Panel

A stretchable background that keeps its corners and edges intact at any size, built from a Texture or a Material.

## Add it

Select an actor in a Scene Layer, then choose **Add Component > Common > 2D Panel**. You can also place a ready-made actor from **Place Actors > Common > 2D Panel**.

## Settings

| Setting | Description |
| --- | --- |
| Source | Texture (default) or Material. Decides which picker shows below. |
| Texture or Material | The [Texture](../assets/texture.md) to slice, or the [Material](../assets/material.md) or Material Instance to draw: a [User Interface](../graphics/materials.md#user-interface-materials) Material or an Instance of one. Materials of other domains are not listed, and are not drawn if a script sets one. |
| Nine Slice Margin | How much of each edge of the source stays unstretched, Left, Top, Right, Bottom, each from 0 to 1. 0.5 is half of that edge. Default 0. |
| Tint | A color and alpha multiplied into the panel. Default white. |
| Opacity | How opaque the panel is, from 0 (invisible) to 1 (default). Child actors fade with it, each at its own Opacity times this ([Opacity](../scenes/scene-layers.md#opacity)). |
| Hit Test | Whether taps hit the panel. Ignore (default) lets them pass through. Block takes the tap and stops it. Pass Through takes it and lets it continue to what is behind. |

Below **Nine Slice Margin** the Inspector shows a preview of the source with the margins marked as dashed lines. Open the arrow beside **Nine Slice Margin** and drag a side to watch its line move.

## Notes

- Scene Layers only.
- A panel with no Texture, or with no User Interface Material, draws nothing. It still lays out, clips and holds its children, takes taps by its **Hit Test**, and you can select it in the viewport, so use one as an invisible container.
- The margins cut the source into nine parts. The corners keep their size when you resize the panel, the edges stretch along one direction, and the centre stretches both ways.
- If the panel becomes smaller than its margins, the margins shrink to fit.
- A Material spans the whole panel as one element, so [User Interface Input](../scripting/material/user-interface-input.md) gives the panel's own size in pixels. Use [Rounded Rectangle](../scripting/material/rounded-rectangle.md) for corners that keep their size.
- Resize a free panel with the box around the actor in the viewport. The panel is unlit.
- **Opacity** and **Tint** are also variables for graphs. Animate them with [Tween 2D Opacity](../scripting/class/tween-2d-opacity.md) and [Tween 2D Tint](../scripting/class/tween-2d-tint.md).
- Add a [2D Button](2d-button.md) to the same actor to make the panel clickable.
- Child actors fill the panel by default, less its Content Padding; their alignment and slot Padding place them, and none is ever larger than the panel unless its Size Limits ask.
- A panel placed inside another element has no size of its own, as a Border in Unreal: it is its children plus its **Content Padding**, and an empty one is just its Content Padding (nothing at all without it). Its slot's Fill alignment, its cell and its **Size Limits** decide the rest, so give it a fixed size with **Min Width** and **Min Height** (and the Max limits), a [2D Size Box](2d-size-box.md) around it, or a Fill alignment ([Size, size limits and Size to Content](../scenes/scene-layers.md#size-size-limits-and-size-to-content)). This applies to a panel that is the only thing its actor draws: a panel beside another visual on the same actor, such as a 2D Text or a 2D Texture, is a background to it, and the actor keeps the size of the largest thing it draws, as it does when it is free.
- A free panel, at the top of the layer, keeps its own **Size**. A new one starts with **Size to Content** on in the **Layout** section of its card, so it takes the size of its children and Content Padding; until it holds something it keeps its own size. A **Size** you type on an empty panel therefore lasts only until its first child arrives, and so do the Offsets that stretching **Anchors** show for it; the Size row's tooltip says so while the panel is empty. Turn Size to Content off first to size the panel yourself.
- Every 2D Panel slices its nine parts for the size it draws, also a second panel on the same actor.
- **Clipping** in the **Layout** section of its card decides whether child actors that run past its edges are drawn there: **Clip** cuts them off at its rectangle, **Allow Overflow** lets them show, and **Inherit** (default) does what the container holding it does ([Clipping](../scenes/scene-layers.md#clipping)).

## Related

- [Scene Layers](../scenes/scene-layers.md)
- [2D Texture](2d-texture.md)
- [2D Material](2d-material.md)
