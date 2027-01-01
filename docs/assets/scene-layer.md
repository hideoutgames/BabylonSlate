---
asset: SceneLayer
---

# Scene Layer

An unlit 2D overlay that draws on top of world Scenes: a HUD, a pause menu or a title screen. A [Layer Component](../components/layer-component.md) can also show one on a panel in the world or on screen at an actor.

## Create

In the **Content Browser**, choose **New Asset > World > Scene Layer**.

## Editor

Double-tap a Scene Layer to open it.

- **Viewport**: always 2D and unlit, over a neutral mid grey that stands in for the world (a [Multiply](material.md#multiply-on-scene-layers) element darkens it). The orange frame is the layer's design canvas, placed by its **Canvas Size** and **Root Pivot**; **Preview Size** in the toolbar shows the layer on another screen shape, as its [anchors](../scenes/scene-layers.md#canvas-and-anchors) lay it out there. It draws at the screen's full resolution and quality, as the game does, whatever the Scalability level or Engine Settings. As in the game, the project's post-processing never draws on a layer: no ambient occlusion, reflections, volumetric lighting, screen-space shadows, bloom, color grading, vignette or upscaling, including on a 3D mesh in it. Tap or click an element to select it: the front one under the pointer is selected, even where it is faint or transparent, such as a 2D Joystick without Materials or an empty 2D Painter. Locked and hidden actors are skipped.
- **Outliner**: the layer's actors. Tap **+** to place them; **Place Actors** lists every built-in 2D element by group ([Create and edit a layer](../scenes/scene-layers.md#create-and-edit-a-layer)).
- **Inspector**: the selected actor, or the layer's settings when nothing is selected.
- **Output Log** and **Compiler Results**: messages and script errors.
- **Scene Mode** picker: **Design**, **Script** or **Timeline**. Script edits the layer's own [Scene Layer Script](../scripting/scene-scripts.md); [Timeline](../scenes/timeline.md) edits its Timeline Clips.

Overlay components, such as 2D Text and 2D Button, work only in Scene Layers.

## Settings

Clear the selection to show **Scene Settings** in the **Inspector**.

| Setting | Description |
| --- | --- |
| Name | The layer's display name. |
| Enable Physics | Off by default. When on, each copy of the layer simulates its Rigid Bodies and Colliders in its own 2D world. |
| Tick on Pause | Off by default. When on, every actor in the layer, its animations, the layer's Timeline Clips and its Scene Layer Script keep running while the game is paused, whatever their own Tick on Pause. |
| Gravity | Gravity for that 2D world. |
| Canvas Size | **Fullscreen** (the default: the project's Custom Resolution, or 1920 × 1080 without one), **Desired** (the bounds of the content) or **Custom** (**Custom Size** in pixels). |
| Root Pivot | The point of the canvas on the layer's origin and on the matching point of the screen, picked on a grid of nine points; elements without anchors follow it. Default **Center**. |
| Canvas Scaling | **Fit to Screen** (the default) scales the canvas to the screen without stretching; **True Pixel Size** shows it at its pixel size. |
| Camera Location | Where the layer's camera starts, as an offset from the view the canvas gives it. Default 0, 0. |
| Scene Layer Post-Processing | The project's passes shared by every layer, the same list as **Project Settings > Rendering > Scene Layer Post-Processing**. **Add Pass** picks a Material. See [Scene Layer post-processing](../scenes/scene-layers.md#scene-layer-post-processing). |

## Related

- [Scene Layers](../scenes/scene-layers.md) ([Canvas size and scaling](../scenes/scene-layers.md#canvas-size-and-scaling))
- [Scene](scene.md)
- [Class](class.md)
- [Post-Processing](../graphics/post-processing.md)
- [Create Scene Layer](../scripting/class/create-scene-layer.md)
