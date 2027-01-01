---
component: SpriteComponent
---

# Sprite

Draws a 2D image from a Sprite asset, or a Texture a script converted, on a flat quad.

## Add it

Select an actor, then choose **Add Component > Rendering > Sprite**. You can also place a ready-made actor from **Place Actors > 2D > Sprite**.

## Settings

| Setting | Description |
| --- | --- |
| Asset | The [Sprite](../assets/sprite.md) to draw. |
| Sorting Layer | The layer the sprite draws on. Default **Default**. |
| Order in Layer | Order within the layer. Higher values draw in front. Default 0. |
| Shading Mode | **2D**: lit by the scene's [2D Lights](light-2d.md), and unlit while the scene has none. **3D**: lit by 3D lights and environment lighting, like a Material surface. **Unlit**: always drawn as it is. Default **2D**. |
| Cast Shadows | Whether it casts a shadow in a lit world scene. Default off, because it is unlit. |
| Tint | Multiplies the image's color and alpha, in every Shading Mode. White, the default, leaves it as it is; an alpha below 1 makes it see-through. |
| Flip X | Mirrors the image left to right about its pivot. Default off. |
| Flip Y | Mirrors the image top to bottom about its pivot. Default off. |

## Notes

- Use **3D** to light a 2D element in a 3D game. With **3D**, 2D Lights do not light it; with **2D**, 3D lights do not.
- Works in world scenes and in Scene Layers.
- A sprite is one-sided: it shows its front, the side the 2D view looks at (facing −Z), and nothing from behind. To see it from the other side, turn the actor 180 degrees around Y. Flip X mirrors the image, but does not turn its front.
- With no Sprite set, the editor shows a white placeholder square so you can see and select the actor. While the game runs, it draws nothing until a Sprite is set, for example by a script's **Set** on its **Asset** in **Begin Play**; the Sprite then appears as soon as its image is loaded. A sprite with no Sprite but with a Material assigned draws that Material on a default-size square while the game runs.
- On a [Scene Layer](../scenes/scene-layers.md#draw-order), a sprite on the **Background** Sorting Layer draws among the layer's 2D elements by **Z-Order** and then the **Outliner**, and its Order in Layer does not move it past them. A sprite on **Default** or a later Sorting Layer draws above every 2D element of the layer, ordered by Z-Order, then Sorting Layer and Order in Layer, as in a scene. The editor and the game draw them the same way.
- Sorting Layers are listed back to front in **Project Settings > Game > Sorting Layers**. Layers further down the list draw in front.
- Sprites use cut-out transparency, so semi-transparent pixels do not blend.
- To show a Texture without making a Sprite asset, set **Asset** from a script with Set Sprite and [Convert to Sprite](../scripting/class/convert-to-sprite.md). It shows the whole image as a new Sprite would: centred pivot, one collision box over the image.
- To animate a sprite, add an [Animation Graph](animation-graph.md) that plays a [Sprite Animation](../assets/sprite-animation.md). It plays on the actor's first Sprite; other Sprites on the actor keep their own image.
- To make it solid, add a [Collider](collider.md) and a [Rigid Body](rigid-body.md).
- Tint and the flips change only the picture. The quad keeps its size and its pivot stays on the actor's origin, and a Collider on the actor (Sprite Collision included), child actors and child components do not change or move.
- A flip combines with an Animation Graph's **Flip Frame**: both on mirrors the image back. A Sprite Animation keeps playing flipped and tinted.
- Tint does not change a Material override, which draws as its Material sets. Scripts set them with [Set Sprite Tint](../scripting/class/set-sprite-tint.md) and [Set Sprite Flip](../scripting/class/set-sprite-flip.md), and a Timeline can animate them.

## Related

- [Sprites](../2d/sprites.md)
- [2D](../2d/index.md)
