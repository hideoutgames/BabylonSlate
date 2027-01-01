# Graphics

Haptic renders with Babylon.js. Project-wide rendering choices live in **Project Settings > Rendering**, and each scene can override some of them in the **Inspector** when nothing is selected. The same settings drive the editor viewport, asset previews, Play and exported games.

Open **Settings > Project Settings** and choose **Rendering**. Rendering changes apply together when you close the dialog, for example with **Done**. The editor then reloads open scenes and previews; if the renderer has to restart it shows **Updating Rendering**. Open documents and unsaved edits are kept.

## Render Mode

| Mode | Look |
| --- | --- |
| **PBR** | Physically based lighting. The default. |
| **CEL** | Banded, cartoon-style lighting with hard light and shadow steps, optional highlights and outlines. |

When **Render Mode** is **CEL**, a **CEL Shading** section appears in Project Settings, and each scene can override its values. See [Lighting](lighting.md#cel-shading).

## Pixel art

**Pixel Art** in Project Settings draws the world as few, large, hard pixels, in either render mode, with optional outlines in whole game pixels. Each scene can override it. See [Pixel art](pixel-art.md).

## Large worlds

Turn on **Large World Rendering** in the **Pipeline** section when your world reaches kilometres from the origin, such as a long road, a flight or an open map. Far from the origin, positions lose precision, and without it objects and shadows there shake as the camera moves. With it on, Haptic draws everything relative to the camera, so the world stays steady wherever the camera goes.

- It is off for new and existing projects. Most games stay within a few hundred metres of the origin and do not need it.
- It costs a little time every frame, because every object's placement is worked out again whenever the camera moves.
- It applies to the editor viewport, previews, Play, Preview Build and exported games alike.
- Changing it restarts rendering in the editor, which shows **Updating Rendering**. While a game is playing, the change applies after you stop.

## Shader compilation

Light changes never compile shaders: a light switching on or off, spawning, moving, entering or leaving the light budget, or starting or stopping casting shadows shows at once. A light that starts casting shadows lights as before until its shadows are ready, then its shadows appear. When something already on screen needs a new shader, such as a Material whose texture finishes loading, the Scene Viewport, Play, Preview Build and exported games keep drawing it with the shader it had while the graphics driver compiles the new one in the background, so nothing waits. When many things change shaders at once, they switch over a few frames rather than all in one. Play compiles the materials of what it may spawn while the scene loads, and also draws them once behind the loading screen, since some devices pause on a shader's first draw; an object that spawns with a shader nothing compiled yet stays invisible for those few frames instead, then appears whole, all its parts on the same frame, and nothing else waits. If such a shader fails to compile, the object keeps the shader it had, or the part that uses it stays invisible if it had none. When a view does wait for shaders while a scene loads and one fails to compile, or none of them is compiling any more for about ten seconds, the game continues and the view keeps its last image until the problem is fixed; a compile that takes longer than a minute does the same.

Play keeps the shaders it compiled when you stop it, so the next Play in the same editor session loads faster: most of its shaders are already compiled. It keeps up to a few hundred, dropping the least recently used first, and lets them go when you close the project or the graphics device is lost.

## Scalability

**Scalability** sets quality per group: **Shadows**, **Resolution**, **Textures**, **Materials**, **Geometry**, **Water**, **Post-Processing** and **Lighting**. Pick a level for all groups with **Overall Quality**, or set groups individually. When groups differ, Overall Quality shows **Custom**.

Scalability belongs to the device, not the project: set it in **Engine Settings > Scalability**. Every device starts at Medium. The editor and Play use this device's Scalability. A game you package, and a Preview Build, starts with the Scalability of the device that made it, except the groups the project sets in its **Packaged Scalability**, on every device that runs it: see [Quality in the packaged game](../publishing/index.md#quality-in-the-packaged-game). The project decides methods and values that depend on its content (its **Anti-Aliasing Method**, shadow look and **Occlusion Culling**, in **Project Settings > Rendering**); the device decides quality and cost. See [Scalability](../editor/settings.md#scalability) in Settings.

| Level | Target device | Resolution Scale | Texture Budget | Local lights | Shadow Distance (m) | Screen-Space Shadows | Reflection Shadows |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Low | Budget Android phone | 0.75 | 384 MiB | 6 | 80 | Off | Off |
| Medium | Apple A16 | 0.85 | 768 MiB | 32 | 150 | Off | Off |
| High | Performance desktop | 1 | 1024 MiB | 64 | 250 | Off | Off |
| Ultra | High-end gaming PC | 1 | 2048 MiB | 256 | 400 | High | On |

The scene's images and shadows share a fixed amount of graphics memory. A high level in a very large window can ask for more than that. The game then keeps drawing: shadows get a smaller map, and effects that do not fit, such as **Real-Time Reflections** first, are left out. [Get Effective Scalability](../scripting/class/get-effective-scalability.md) shows those effects as off, and its result names them. A lower level, a lower **Resolution Scale** or a smaller window brings them back. [Pixel Art](pixel-art.md) is left out only when its own small pictures do not fit; the world then draws without it, at the size of its samples and enlarged smoothly, until there is room again.

Targets are guides, not guarantees. Profile on the devices you ship to.

- **Resolution Scale** trades sharpness for frame rate: the world draws at that fraction of the output's width and height. It stays fixed while the game runs, so pick the scale your target device holds its frame rate at. It scales the world only, never [Scene Layers](../scenes/scene-layers.md).
- Scalability never lowers Scene Layers: on every level they keep full quality and their full resolution, which is the screen's, or the design size with some [Custom Resolution](#resolution-and-frame-rate) settings.
- **Texture LOD Bias**, **Texture Anisotropy** and **Texture Budget (MiB)** control texture detail and memory. Unused textures are released above the budget. On phones and tablets the budget is never more than 768 MiB, whatever you set.
- **Quality Switch**, in the **Materials** group, is the input that every [Quality Switch](../scripting/material/quality-switch.md) node takes, so it decides how detailed those materials are. Lowering **Textures** to save memory does not change it.
- **Auto LOD** and **LOD Distance Scale** control simplified model levels. See [Models](models.md#automatic-lod).
- **Mirror Reflections** caps what every [Mirror](../components/mirror.md#cheaper-reflections) draws live: **Everything** (no cap, the default at every level), **Moving Actors** or **Environment**. A Mirror whose own **Reflects** already draws less keeps its setting. In Play, `quality geometry mirrors everything`, `movingActors` or `environment` switches it for the session.
- Water and post-processing groups are covered in [Water](water.md#water-quality) and [Post-Processing](post-processing.md#quality).

## Occlusion culling

With **Occlusion Culling** on (**Project Settings > Rendering > Pipeline**, on by default), Play, Preview Build and exported games skip objects that are wholly hidden behind solid shapes. Fewer draws can raise the frame rate in dense scenes, such as streets and rooms. Whether it pays depends on your content, so it is a project setting, not a quality level's. To turn it off completely, clear it in **Project Settings**, which covers Play and every game you package, and in **Engine Settings** > **Viewport**, which covers the editor's Scene viewports.

- Box, Sphere and Cylinder meshes from a Mesh component hide what is behind them, and Plane meshes do when two-sided.
- An imported model hides what is behind it when it is closed and solid: on import, Haptic finds a box that fits inside it, and uses that box. Open and flat models, and models whose animations move or deform their meshes, do not hide anything, and a model only hides things while you look at it from outside. The box stays as it was found until you import the model again.
- A Mesh component's **Occluder** chooses per object: **Auto**, **Always** (even when small on screen) or **Never**.
- A shape hides things only while it is opaque, fills enough of the screen, and is not see-through or animated by its material.
- Objects are only skipped when no part of them could be in view. Shadows, reflections, captures and picking still include them.
- When a view keeps finding nothing to skip, occlusion culling checks less often, up to once every 33 frames, and draws everything in view in between. It goes back to every frame as soon as it skips something. The picture is the same either way; `stat draws` then shows **Occlusion** as **Idle**.
- Scene viewports in the editor always cull, whatever the project says. To turn that off, clear **Occlusion Culling** under **Engine Settings** > **Viewport**. That setting does not change the project's.
- In Play, `quality geometry occlusion on` or `off` switches it for the session (`quality reset` returns to the project's), and [Set Occlusion Culling](../scripting/class/set-occlusion-culling.md) does the same from a script; and `stat draws` shows how many objects it skipped and what that cost. `showocclusion on` shows the solid shapes it uses, and `freezeocclusion on` keeps the current view's result while you move with `freecam`, so you can see what it skipped.

## Resolution and frame rate

| Setting | Description |
| --- | --- |
| **Custom Resolution** | Sets a design size for Play and exported games. On for new projects. A Scene Layer's Fullscreen canvas is this size ([Canvas size and scaling](../scenes/scene-layers.md#canvas-size-and-scaling)). |
| **Render Size** | The design width and height, 1 to 8192 pixels each. Default 1920 × 1080. |
| **Black Bars** | Adds bars to keep the design size. Off fills the window without stretching. On a screen smaller than the design size, with **Smooth** upscaling, the world draws only as many pixels as the screen shows it at, times **Resolution Scale**, so a phone does not pay for a 1920 × 1080 picture. What you see stays the same: the framing, positions and sizes in design pixels, and Scene Layers, which still draw at the design size. |
| **Upscaling** | Shown with Custom Resolution. **Smooth** fits the design size to the window and draws no more of it than the window shows. **Pixelated** enlarges it by the largest whole multiple that fits, so every game pixel is the same sharp square: a 320 × 180 game shows at × 4 in a 1366 × 768 window. With **Black Bars**, bars fill the rest. Without them, the view extends past the design size to fill the window, and cameras show more of the scene there instead of stretching it; a window smaller than the design size shows bars all the same. Pixelated always draws at full resolution: **Resolution Scale** does not apply, and neither do **FSR Upscaling** or **Anti-Aliasing**, which would soften the pixels. Menus and text from Scene Layers enlarge with the game, unless **Native Resolution Scene Layers** is on. While [Pixel Art](pixel-art.md) draws with **Black Bars** on, its picture is fitted with hard pixels whichever is chosen. |
| **Native Resolution Scene Layers** | Shown with Custom Resolution; it takes effect only with **Pixelated** upscaling. Off by default. When on, the world still draws at the design size and enlarges by the same whole multiple, pixel for pixel as before, but [Scene Layers](../scenes/scene-layers.md) draw at the screen's full resolution, so menus, shapes and text stay sharp instead of enlarging into blocks. See [Sharp Scene Layers over pixel art](#sharp-scene-layers-over-pixel-art). |
| **Play Frame Cap** | How often Play, Preview Build and exported games run and draw a frame. **Automatic**, the default, follows the display's refresh rate on every device. **Display Refresh Rate** runs once per refresh of the display on every device: 60 frames a second on a 60 Hz screen, 120 on a 120 Hz one. **Frames per Second** sets a cap of your own on every device. See [Frame cap](#frame-cap). |
| **Follow System**, **Aspect Ratio** | Play Preview aspect. Turn off Follow System to use a fixed ratio. |

### Sharp Scene Layers over pixel art

With **Native Resolution Scene Layers** on, a 320 × 180 game in a 1920 × 1080 window draws its world at 320 × 180 and enlarges it × 6 with sharp square pixels, while its Scene Layers draw on all 1920 × 1080 screen pixels.

- Layouts do not change: positions, sizes and anchors stay in pixels of the design resolution, and a 100 × 20 button still covers 100 × 20 game pixels. Each game pixel simply shows more detail. Pointer and touch input map as before.
- Layer Components shown on the screen stay on the world's pixel grid, so they line up with the world's pixels.
- Pixel fonts, such as the built-in Ark Pixel, still draw their own pixels. Fonts drawn with **MSDF** are fully sharp. Other bitmap text in a Scene Layer is drawn with as many texture pixels per game pixel as the multiple, up to 8 (fewer for very large text), so it stays sharp. Text already on screen when the window's multiple changes sharpens the next time it is rebuilt, for example when its text changes.
- Scene Layer post-processing and Background Blur run at the screen's full resolution, which costs more on large screens.
- Screenshots of the game are the screen's full size.
- It applies while a Scene Layer is shown; without one, the game draws as it does with the setting off. With **Smooth** upscaling it has no effect.

On iPhone and iPad, the editor and packaged games draw at up to 60 frames per second, also on 120 Hz ProMotion displays, and at up to 30 in Low Power Mode: the system's web view sets that limit, whatever the frame cap.

### Frame cap

**Play Frame Cap** starts on **Automatic**, which follows the display's refresh rate on every device: computers, phones and tablets, in the app or in a browser. **Display Refresh Rate** does the same, and **Frames per Second** sets a cap of your own, which applies on every device.

A lower cap gives a device less to do, so it stays cooler and its battery lasts longer: a phone or tablet that draws a detailed 3D scene 60 times a second can get hot within minutes. On some devices, though, the game can run below a low cap: the device slows itself down under the lighter load, until a detailed scene no longer fits the longer frame. If you set a cap such as 30, play for a few minutes on the devices you care about and check the frame rate.

The game runs its logic once for every frame it draws, so the frame cap also sets how often [**Event Tick**](../scripting/class/event-tick.md) runs. Physics keeps its own rate, **Physics Rate** in **Project Settings > Physics**, whatever the frame rate ([Physics](../physics/index.md)).

A cap is paced in whole refreshes of the display, so every frame is the same length and **Delta Seconds** stays the same from frame to frame. The game runs at the fastest rate at or below the cap that divides the display's refresh rate evenly:

| Cap | 60 Hz display | 90 Hz | 120 Hz | 144 Hz |
| --- | --- | --- | --- | --- |
| 30 | 30 | 30 | 30 | 28.8 |
| 60 | 60 | 45 | 60 | 48 |
| 72 | 60 | 45 | 60 | 72 |

While nothing on screen changes, such as in a menu or a puzzle waiting for a tap, the game keeps running every frame, but frames that would show the same picture again are not sent to the graphics chip, which saves battery and heat. The next frame that differs shows at once. A character's idle animation, a particle effect or a Material that uses Time keeps the picture changing.

Haptic measures the display while the game runs, so the first frames after Play starts run at the cap itself until the measurement settles. A cap at or above the display's refresh rate runs once per refresh, like Display Refresh Rate. [Set Frame Cap](../scripting/class/set-frame-cap.md) changes the cap for the session.

The editor viewport has its own **Viewport Frame Cap (FPS)** in **Engine Settings > Viewport**, halved while the viewport sits idle when **Half Rate When Idle** is on. Like Play's, it keeps frames evenly spaced: on a display whose rate it does not divide, the viewport runs at the next lower rate that does, such as 48 frames per second for a cap of 60 on a 144 Hz display. Change **Resolution Scale**, **Post-Processing** or **Texture Budget (MiB)** under **Rendering Overrides** there to draw the editor's views and Play with other values than this device's Scalability; packaged games are unchanged.

## Viewport Mode

The viewport's **View** menu chooses how the editor draws the scene: **PBR** (or **CEL**), **Unlit** or **Wireframe**. **Wireframe** draws each Material's color without lighting, so the wires show in a scene with no lights. The **View** button shows the current choice. This only changes how the editor draws the scene. Play and exported games always use the project's Render Mode.

In a project or scene that draws [Pixel Art](pixel-art.md), the same menu has **Show Pixel Art**: clear it to edit at the screen's resolution.

## Change quality from scripts

Scripts can change rendering for the current session without editing project settings:

- [Set Scalability Preset](../scripting/class/set-scalability-preset.md) applies a level to every group.
- [Set Render Scale](../scripting/class/set-render-scale.md), [Set Render Resolution](../scripting/class/set-render-resolution.md), [Set Frame Cap](../scripting/class/set-frame-cap.md) and [Set Render Mode](../scripting/class/set-render-mode.md) change one setting.
- [Set Anti-Aliasing Method](../scripting/class/set-anti-aliasing-method.md), [Set Occlusion Culling](../scripting/class/set-occlusion-culling.md) and [Set Shadow Appearance](../scripting/class/set-shadow-appearance.md) override the project's own choices for the session. Levels never change them.
- [Set Pixel Art](../scripting/class/set-pixel-art.md), [Set Pixel Art Enabled](../scripting/class/set-pixel-art-enabled.md), [Set Pixel Art Style](../scripting/class/set-pixel-art-style.md) and [Set Pixel Art Outlines](../scripting/class/set-pixel-art-outlines.md) change [Pixel Art](pixel-art.md) for the session.
- [Get Effective Scalability](../scripting/class/get-effective-scalability.md) reads what the renderer applied, and [Event On Scalability Changed](../scripting/class/event-on-scalability-changed.md) runs when a request is confirmed or rejected.
- [Reset Scalability to Defaults](../scripting/class/reset-scalability-to-defaults.md) clears session changes.

Other Scalability nodes cover each group, such as [Set Shadow Quality](../scripting/class/set-shadow-quality.md), [Set Texture Quality](../scripting/class/set-texture-quality.md) and [Set Material Quality](../scripting/class/set-material-quality.md). During Play you can also use the `quality` console command; see [Console](../debugging/console.md).

## In this section

- [Lighting](lighting.md): lights, environment lighting and the light budget.
- [Shadows](shadows.md): shadow settings and per-light shadows.
- [Cameras](cameras.md): cameras, the Default Camera, the Layer Camera and Spring Arm.
- [Sky and Fog](sky-and-fog.md): skyboxes, distance fog and volumetric fog.
- [Post-Processing](post-processing.md): bloom, color grading, anti-aliasing and post-process Materials.
- [Materials](materials.md): authoring Materials, instances and functions.
- [Water](water.md): water bodies, water quality and buoyancy.
- [Particles](particles.md): emitters, Particle Graphs and Particle Systems.
- [Render Targets](render-targets.md): capturing the scene into a texture.
- [Models](models.md): models, skeletons, animation clips and automatic LOD.
- [Geometry](geometry.md): splines, cables, deformers, runtime meshes, outlines and 3D text.
