---
asset: Scene
---

# Scene

A 3D or 2D world: the actors you place, plus settings for the environment, physics and the editing grid.

## Create

In the **Content Browser**, choose **New Asset > World > Scene**. A new Scene is empty and has the **Viewport** and **Physics World** of the open Scene, or of the Startup Scene while no Scene is open: the **Outliner** has no actors, there is no sky, light or Default Camera, and the **Environment** color is black. Add actors from **Place Actors**.

The **Basic 3D** starter in the Project Browser begins with a Scene that holds a Mannequin character (an animated model in a capsule collider), a 100 m floor with ground around it to the horizon, a skybox, a directional light and a camera set as the Default Camera. The **Basic 2D** starter begins with a 2D Scene that holds a camera and a robot character. The **Blank** starter's Scene is empty, like a new one.

## Editor

Double-tap a Scene to open it.

- **Viewport**: place, select and move actors. The toolbar switches between 3D and 2D and holds gizmos, snapping and viewport options.
- **Outliner**: the actor hierarchy. Tap **+** to place actors.
- **Inspector**: the selected actor's components, or **Scene Settings** when nothing is selected.
- **Output Log** and **Compiler Results**: messages and script errors, docked below the viewport.
- **Scene Mode** picker: **Design**, **Landscape**, **Foliage**, **Script** or **Timeline**. Script edits the Scene's own [Scene Script](../scripting/scene-scripts.md); [Timeline](../scenes/timeline.md) edits its Timeline Clips.

## Settings

Clear the selection to show **Scene Settings** in the **Inspector**.

| Setting | Description |
| --- | --- |
| Name | The Scene's display name. |
| Game Instance | Read-only. Set it in **Project Settings > Game**. |
| Viewport | **3D** or **2D**. The same as the toolbar button. |
| Physics World | **3D (Havok)** or **2D (Rapier)**. A Scene uses one or the other. Changing Viewport does not change it. |
| Environment | Background color. |
| Fog | Turns on distance fog. On in a new 3D Scene. Shows **Fog Mode** (**Linear**, **Exponential** or **Exponential Squared**), **Match Sky** and **Fog Color**, then **Fog Start** and **Fog End** for Linear, or **Fog Density** for the others. |
| Default Camera | The placed actor Play looks through when the Scene starts. **None** starts on the Layer Camera. |
| Gravity | In world units per second squared. Default 0, −981, 0 (9.81 m/s² down). When a script changes it, Dynamic bodies at rest wake, except those with a **Gravity Scale** of 0. See [Units and Scale](../start/units.md). |
| Grid Snap | Distance moved actors snap to while snapping is on. The same as **Grid Snap** in the viewport toolbar. Default 100 (1 m). |
| Grid Size | Distance between the major lines of the viewport grid. The same as **Grid Size** in the viewport toolbar. Default 100 (1 m). |
| Grid Subdivisions | How many minor cells each grid cell is split into; **1** hides the minor lines. Default 4. |
| Layer Camera Location | Where the Scene's Layer Camera starts, and the centre of the orange outline drawn in 2D. Default 0, 0. |
| Layer Camera Width, Layer Camera Height | The area the Layer Camera frames, in world units, and the size of the orange outline. Default 1600 × 900. |

Below the settings are collapsible sections:

| Section | Description |
| --- | --- |
| Post-Process Passes | Ordered full-screen passes. **Add Pass** picks a post-process Material; each pass has **Enabled** and **Scalable** switches. |
| Shadows | Shadow overrides for this Scene, applied over each device's Shadows in **Engine Settings > Scalability**. See [Override shadows in a scene](../graphics/shadows.md#override-shadows-in-a-scene). |
| Environment Lighting | Image-based lighting for this Scene, including **Environment Source** and **Environment Texture**. |
| Post-Processing | Overrides of the project's post-processing effects for this Scene. |
| CEL Shading | Overrides for this Scene. Shown only when the project uses the CEL render mode. |
| Pixel Art | Overrides for this Scene: whether its world draws as [Pixel Art](../graphics/pixel-art.md), the picture's height and its outlines. |
| Water | This Scene's **Water Style** and **Waves From Style**. See [Water Style](../graphics/water.md#water-style). |
| Scene Layers | **Add Layer** picks a [Scene Layer](scene-layer.md) to show with this Scene. Each entry has an enable switch and a **Z-Order**; higher values draw on top. |

## Related

- [Scenes](../scenes/index.md)
- [Actors](../scenes/actors.md)
- [Scene Layers](../scenes/scene-layers.md)
- [Post-Processing](../graphics/post-processing.md)
- [Lighting](../graphics/lighting.md)
- [Shadows](../graphics/shadows.md)
- [Sky and Fog](../graphics/sky-and-fog.md)
