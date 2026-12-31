---
component: 2DPostProcessingPanelComponent
---

# Post-Processing Panel

Runs a post-process Material over the part of a Scene Layer inside its rectangle, such as a blur behind a menu or a glitch on one HUD element.

## Add it

Select an actor in a Scene Layer, then choose **Add Component > Helpers > Post-Processing Panel**. You can also place a ready-made actor from **Place Actors > Helpers > Post-Processing Panel**.

Everything on the actor and under it in the Outliner is the panel's content: its own visuals and every child, grandchild and further descendant. To add content, select the panel's actor and use **Place Actors**, which places into it (its title reads **Place In** and the actor's name). A child fills the panel by default.

## Settings

| Setting | Description |
| --- | --- |
| Enabled | Off, the content draws as under any other actor and the panel costs nothing. Default on. |
| Material | A [Material](../assets/material.md) whose **Domain** is **Post-Process**, or a Material Instance of one. It runs over the panel's content in the game. **None** (the default) draws the content as if the panel were not there. |
| Opacity | Fades the panel and everything it holds, from 0 (invisible) to 1 (default): each element inside draws at its own Opacity times this ([Opacity](../scenes/scene-layers.md#opacity)). |

## How it draws

- The panel is the actor's square, sized by the actor's scale as a [2D Panel](2d-panel.md) is. Resize it with the box around the actor in the viewport. Placed inside another element it has no size of its own, as a 2D Panel: it is its children plus its **Content Padding**, and **Size Limits**, a Fill alignment or a [2D Size Box](2d-size-box.md) give it a fixed size.
- In the game, the content draws into an image the size of the panel's rectangle on screen, in screen pixels. The Material runs over that image, and the result takes the panel's place in the layer, in Z-Order with the layer's other elements. Read the content with [Scene Color](../scripting/material/scene-color.md); where nothing is drawn it is transparent.
- Content outside the rectangle is cut off.
- A turned panel (**Rotation** on its actor, on one above it or on the Layer Camera) draws its content upright into the image, and the result is drawn turned: the effect covers the turned rectangle, and a Material with a direction, such as a gradient, turns with it.
- A panel inside another panel draws first. Its result is part of the outer panel's content.
- The [Scene Layer post-processing](../scenes/scene-layers.md#scene-layer-post-processing) passes run afterwards over every layer, the panel's result included, as they do without panels.
- Taps and clicks reach the content where it shows: inside the rectangle, as if the Material were not there.
- Part of the panel off screen: only the part on screen is drawn. All of it off screen: nothing of it is drawn.
- A [Render Transform](../scenes/scene-layers.md#render-transform) on the panel component, on the panel's actor or on an actor above it transforms the processed picture as one (the component's moves everything on the actor and under it, as the actor's would, about the panel's rectangle): the content draws into the image untransformed, and the result is drawn moved, turned, scaled and slanted, so the effect covers the transformed rectangle with the content. Whether it is on screen follows where it is drawn. Taps and clicks still reach the content inside the untransformed rectangle.

## Notes

- Scene Layers only.
- The editor viewport draws the content without the Material. It runs only in the game.
- A panel scaled down a long way by a render transform keeps its image within about four screens' worth of pixels: past that, the image covers the same rectangle at a lower resolution.
- Each enabled panel with a Material costs an image of its size and one pass every frame, and its content no longer shares draw calls with the rest of the layer. Moving the panel keeps its image. Resizing it makes a new one, and the panel shows the old image at the new size for the few frames until the new one is ready. Leave **Enabled** off, or the Material empty, when you do not need it.
- Child actors inherit the actor's scale, as under any scaled actor.
- Change the Material's parameters while the game runs: read the component's **Material Object** variable with **Get Material Object**, and use [Set Material Float Parameter](../scripting/class/set-material-float-parameter.md) or the other Set Material Parameter nodes. It is empty while the panel has no Material.
- Switch the panel on and off with its **Enabled** variable.
- A Material a script sets that has not loaded yet, such as one from a **Soft (Load on Demand)** variable, loads first: the panel keeps its current Material until then. See [Soft and Hard assets](../scripting/variables.md#soft-and-hard-assets).
- If the game draws the panel without its Material, the **Output Log** warns that the post-process Material is missing and names it: it was not loaded, or the game does not include it.
- **Clipping** in the **Layout** section of its card decides whether child actors that run past its edges are drawn there: **Clip** cuts them off at its rectangle, **Allow Overflow** lets them show, and **Inherit** (default) does what the container holding it does ([Clipping](../scenes/scene-layers.md#clipping)).

## Related

- [Scene Layers](../scenes/scene-layers.md)
- [Post-Processing](../graphics/post-processing.md)
- [2D Mask Panel](2d-mask-panel.md)
- [2D Panel](2d-panel.md)
