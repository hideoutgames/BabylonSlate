# Scenes

A scene is a world: the actors you place in 3D or 2D space, plus settings for the environment, physics and the editing grid. Your game plays one world scene at a time. [Scene Layers](scene-layers.md) draw HUDs and menus on top of it, and [Scene Streaming](streaming.md) adds other scenes into it while the game runs.

## Open a scene

1. In the **Content Browser**, choose **New Asset > World > Scene**, or use an existing Scene.
2. Double-tap the Scene to open it. The **Viewport**, **Outliner**, **Assets** and **Inspector** open with it.

Only one scene is open at a time. Opening another scene closes the current one; if it has unsaved changes, the editor asks you to save or discard them first.

A new Scene starts empty, on a black background. It has the **Viewport** and **Physics World** of the open Scene, or of the [Startup Scene](../publishing/index.md#before-you-package) while no Scene is open, so a 2D game gets 2D Scenes. The **Basic 3D** starter in the Project Browser creates a scene with a Mannequin character (an animated model in a capsule collider), a floor, a skybox, a directional light and a camera; the **Basic 2D** starter creates a 2D scene with a camera and a robot character; the **Blank** starter's scene is empty. See [2D](../2d/index.md).

## Move around the viewport

- **3D**: drag with one finger or the mouse to look around, pinch or scroll to zoom, and use three fingers or <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> to fly. Turn on **Pivot Around Center** to orbit instead of looking.
- **2D**: drag to pan, pinch or scroll to zoom. Hold, then drag, to box-select actors.
- The on-screen **Joystick** moves the editor camera too. It is one editor setting for every viewport: turn it on or off in **Viewport Settings** or in **Engine Settings > Viewport**. While **Disable Joystick in 2D Views** is on there (the default), it shows only in 3D.
- To zoom without pinching, turn on **Viewport Zoom Buttons** in [Engine Settings > Accessibility](../editor/settings.md#accessibility): tap or hold **Zoom In** and **Zoom Out** in the viewport's bottom-right corner. They also appear in other viewports and in asset previews.
- Press <kbd>F</kbd> to frame the selection, or double-tap an actor's icon or the blank space beside its name in the **Outliner**. Double-tapping the name, or **Rename** in the row's **⋯** menu, renames it.
- **View > Reset Editor Camera** returns the view to where a new scene opens: in 3D, looking at the origin from the default angle and distance; in 2D, centred on 0, 0 at the default zoom. It has no key until you assign one in **Engine Settings > Keybinds**.

The editor remembers where you left the view of each Scene, Scene Layer, Class, Prefab and Timeline Clip. It is stored with your editor layout a few seconds after the view stops moving, when you close the tab, and on **Save All**, so the asset opens there again, also after a reload or a restart. You never need to save for it. Moving the view never changes the asset or marks it unsaved, is not an **Undo** step and never shows as a change in source control. Play, Preview Build and exported games always start from the scene's own cameras.

See [Touch Gestures](../start/gestures.md) for the full list.

## The viewport toolbar

The toolbar is three groups that keep their place in every viewport: the tools down the left edge, snapping and selection beside them, and the view controls at the top right.

| Control | What it does |
| --- | --- |
| **Select** | Selects with a tap or click and shows no gizmo, so a drag never moves the selection by accident (<kbd>Q</kbd>). |
| **Move**, **Rotate**, **Scale** | Gizmo for the selection. Keys <kbd>1</kbd>, <kbd>2</kbd>, <kbd>3</kbd>. In 2D the gizmo moves on X and Y, rotates around Z and scales X and Y. While the selection's **Scale** is linked in the **Inspector**, each Scale handle keeps its proportions. |
| **World** / **Local** | Aligns the gizmo with the world axes or the actor's own axes. |
| **Snap Grid** | Snaps gizmo moves to the increment shown on the button (<kbd>G</kbd>). The arrow beside it, or a hold or right-click on it, opens **Grid Settings**. |
| **Drag Select** | The next drag draws a selection box (<kbd>B</kbd>). |
| **Drop** | Drops the selected actors straight down onto the nearest collision surface (<kbd>End</kbd>). |
| **2D** / **3D** | One switch: tap anywhere on it to flip the scene between 2D and 3D (<kbd>Alt</kbd>+<kbd>V</kbd>). The active side is highlighted. |
| **View** | Shows how the viewport draws the scene (**PBR** or **CEL**, **Unlit**, **Wireframe**) and holds **Show Grid**, **Show Outlines**, **Show Pixel Art** (in a project or scene that draws [Pixel Art](../graphics/pixel-art.md#in-the-editor)), **Show Navmesh**, **Show Collisions**, **Show FPS** and **Reset Editor Camera**. |
| **Game Camera** | Looks through the scene's Default Camera (<kbd>Shift</kbd>+<kbd>C</kbd>); viewport navigation then moves that camera. Disabled while the scene has no Default Camera. A hold or right-click on it opens **Camera Speed** instead. Not shown for Prefabs, which have no Default Camera, or for Scene Layers, whose camera only scripts move. |
| **Viewport Settings** | **Joystick**, **Pivot Around Center**, and the **Grid Settings** and **Camera Speed** panels, which open beside the menu. |

Scene Layers have no gizmo tools, so their toolbar starts with **Snap Grid** at the edge.

In a narrow viewport the toolbar first drops its labels (**World**, the snap step and the shading name), leaving the icons. Narrower still, **World** / **Local**, **Drag Select** and **Drop** move into a **More** menu (**…**) beside **Snap Grid**, and **2D** / **3D** and **Game Camera** move to the top of the **View** menu; **Camera Speed** is then in **Viewport Settings** only. The tools on the left always stay.

**Show Outlines** (on by default, <kbd>Alt</kbd>+<kbd>O</kbd>) draws the orange selection outlines, around a selected 3D actor's shape and around a selected 2D element's box ([Selection outlines](#selection-outlines)), and the orange frames around 2D areas: the Layer Camera's view in a 2D scene, a Scene Layer's design canvas, the frame in a Scene Layer Actor's **Prefab** and the outline of a Screen space [Layer Component](../components/layer-component.md). Turn it off to see your content without them. The line the Scene Layer box draws between its handles goes too. Selecting, the gizmos, the Scene Layer box's handles, the grid and its axis lines (**Show Grid**), collision shapes and light, camera and audio guides keep working and showing. **Show Grid** never hides the orange frames; only **Show Outlines** does. It applies to the viewport you change it in until you close that tab, and never changes Play or the game: **Outline** components and CEL outlines still draw.

**Show FPS** (off by default) shows the frames the viewport draws per second as plain text under the view controls, at the right, as a whole number that updates four times a second. It is green from 55, yellow from 25, orange from 15 and red below 15. It is an editor preference: it applies to every viewport and stays on until you turn it off. The viewport draws no faster than **Viewport Frame Cap (FPS)** in [Engine Settings](../editor/settings.md) (default 60), and at half that while it sits idle when **Half Rate When Idle** is on (the default).

### Selection outlines

A selected 3D actor is outlined around its shape. A selected 2D element is outlined by its box instead, the rectangle it takes up, whatever its transparent parts: a sprite by its whole image, a 2D Text by its text box rather than its letters, and a Scene Layer element placed by its parent by the space its parent gives it. The box turns and scales with the element. With several actors selected, each has its own outline. An actor with both 2D and 3D parts is outlined around its shape. The outline stays one pixel wide at any zoom.

**Grid Settings** holds **Grid Size** (visible cell spacing), **Grid Snap** (move increment), **Rotation Snap** and **Scale Snap**. From **Viewport Settings** it opens beside the menu; from **Snap Grid** or the arrow beside it, it opens as a small popup under the button. Changes apply when you press Enter or close it by tapping outside; a value below 0.0001 becomes 0.0001. New scenes use 100 (1 m), 100, 15 and 0.25.

As you zoom out, the grid fades its finest lines and adds coarser ones every 10, 100 and 1,000 cells, so it stays readable from up close to far above the scene. The red line is the X axis and the blue line the Z axis (green Y in 2D).

**Camera Speed** sets how fast the editor camera flies, in world units per second. The speed holds at low frame rates too, down to 4 frames per second. From **Viewport Settings** it opens beside the menu; from a hold or right-click on **Game Camera**, it opens as a small popup under the button. Like **Grid Settings**, a change applies when you press Enter or close it by tapping outside, and an invalid value is never saved.

**Camera Speed** (default 800 units, 8 m, per second), **Joystick** (default on), **Disable Joystick in 2D Views** (default on), **Drop Distance** (default 1,000,000 units, 10 km), **Place on Surfaces** (default on), **Placement Trace Distance** (default 2500 units, 25 m) and **Stack New 2D Actors** (default **Disabled**) are in **Engine Settings > Viewport**. See [Place an actor](actors.md#place-an-actor) and [Draw order](../2d/index.md#draw-order).

## Scene Settings

Tap empty space in the viewport, or clear the selection, to show **Scene Settings** in the **Inspector**.

| Setting | Description |
| --- | --- |
| Name | The scene's display name, which scene events such as [Event On First Scene Loaded](../scripting/class/event-on-first-scene-loaded.md) report. Starts as the asset's name, and renaming the asset sets it again. |
| Game Instance | Read-only. Set it in **Project Settings > Game**. |
| Viewport | 3D or 2D. The same as the 2D / 3D switch in the viewport toolbar. |
| Physics World | **3D (Havok)** or **2D (Rapier)**. A scene uses one or the other. |
| Environment | Background color. |
| Fog | Distance fog, with **Fog Mode**, **Fog Color** and its distance or density settings. See [Sky and Fog](../graphics/sky-and-fog.md). |
| Default Camera | The placed actor Play looks through when the scene starts; **None** starts on the Layer Camera. See [Cameras](../graphics/cameras.md#choose-the-camera-in-view). |
| Gravity | In world units per second squared. Default 0, −981, 0 (9.81 m/s² down). |
| Grid Snap, Grid Size, Grid Subdivisions | The snap distance for moving actors, the distance between major grid lines, and how many minor cells each grid cell is split into. The same as the viewport toolbar's grid settings. |
| Layer Camera Location, Layer Camera Width, Layer Camera Height | Where the scene's [Layer Camera](../graphics/cameras.md#layer-camera) starts and the area it frames, shown as the orange outline in 2D. Default 0, 0 and 1600 × 900. |

Below the settings are the scene's **Post-Process Passes**, its overrides of **Project Settings > Rendering** (**Shadows**, **Environment Lighting**, **Post-Processing**, in the CEL render mode **CEL Shading**, and **Pixel Art**, with the same fields in the same order as there, and **Water**, without **Water Blend Distance**), and the **Scene Layers** that appear with it. See [Post-Processing](../graphics/post-processing.md), [Shadows](../graphics/shadows.md) and [Scene Layers](scene-layers.md).

::: tip
Changing **Viewport** to 2D does not change **Physics World**. Set both for a 2D game.
:::

## Scene modes

The **Scene Mode** picker in the toolbar switches the open scene between **Design** (placing and editing actors), **Landscape** (sculpting terrain), **Foliage** (painting instanced models), **Script** (the scene's own script) and **Timeline** (the scene's Timeline Clips); <kbd>Shift</kbd>+<kbd>1</kbd> to <kbd>Shift</kbd>+<kbd>5</kbd> pick them in that order. See [Landscape and Foliage](landscape.md), [Scene Scripts](../scripting/scene-scripts.md) and [Timeline](timeline.md).

## Play a scene

When **Debug > Start in Open Scene** is on (the default), Play and Preview Build start from the open scene. Otherwise they start from the **Startup Scene** in **Project Settings > Game**, which is also where exported games start. To move to another scene during the game, use [Change Scene](../scripting/class/change-scene.md); changing to the scene you are in reloads it as a fresh copy.

## In this section

- [Actors](actors.md)
- [Prefabs](prefabs.md)
- [Scene Streaming](streaming.md)
- [Scene Layers](scene-layers.md)
- [Landscape and Foliage](landscape.md)
