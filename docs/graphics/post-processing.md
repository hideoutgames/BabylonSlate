# Post-Processing

Post-processing changes the rendered image after the scene is drawn: color, glow, anti-aliasing, ambient occlusion and reflections. Project-wide effects live in Project Settings; each scene can override them and add its own passes built from post-process Materials. [Scene Layers](../scenes/scene-layers.md) have passes of their own, shared by every layer.

## Project effects

Open **Project Settings > Rendering > Post-Processing**. New 3D projects start with **Ambient Occlusion** and a light **Bloom** on, and a **Contrast** of 1.2; every other effect starts off. 2D and Pixel Art Optimized projects start with every effect off.

| Effect | Settings | Description |
| --- | --- | --- |
| **Ambient Occlusion** | **Occlusion Radius** (50), **Occlusion Strength** (1), **Occlusion Distance** (10,000), **Occlusion Resolution Scale** (0.5), **Occlusion Samples** (16) | Darkens creases and contact points between PBR surfaces, most of all in shade: a surface in direct light keeps most of its light. Radius is how far around a point it looks, and it fades out towards Distance from the camera, both in centimetres. A new 3D project has a Strength of 1.2. |
| **Real-Time Reflections** | **Reflection Resolution Scale** (0.5), **Reflection Steps** (32), **Reflection Distance** (5,000), **Reflection Thickness** (20), **Reflection Strength** (1) | Reflects visible objects on lit surfaces whose Material has **Metallic** above 0 or **Specular** above 0.5; unlit surfaces never reflect. It applies in PBR and CEL alike. Distance is how far a reflected ray looks and Thickness how deep it takes objects to be, both in centimetres. Steps limit how far it gets on screen: 32 Steps reflect what is at least about a sixteenth of the picture's height away, fainter with distance: that is the reach at 1,080 lines or more, and a smaller picture reaches farther. Raise them for a tall object on a smooth floor. Environment lighting still covers what is off screen. Built-in water keeps its own [Water Reflections](water.md#water-quality) instead. |
| **Volumetric Fog** | See [Sky and Fog](sky-and-fog.md#volumetric-fog) | Fog lit by scene lights. |
| **Bloom** | **Bloom Threshold** (0.9), **Bloom Weight** (0.15), **Bloom Kernel** (64), **Bloom Scale** (0.5) | Glow around surfaces brighter than the Threshold, a brightness where 1 is white. A new 3D project has a Threshold of 1, a Weight of 0.12, a Kernel of 96 and a Scale of 0.25. At that Threshold plain white does not glow, and anything brighter does. In CEL and **Display Space** nothing is brighter than white, so a Threshold of 1 or more shows no glow there. |
| **Vignette** | **Vignette Weight** (1.5), **Vignette Color** (black) | Darkens the frame edges. |
| **Color Grading** | **LUT Texture** | Remaps final colors through a lookup table. |
| **FSR Upscaling** | **Render Scale** (0.67), **Sharpness** (0.2) | Renders at a lower resolution, then upscales and sharpens with AMD FSR 1. Sharpness goes from 0, the sharpest, to 2, the softest; a Render Scale of 1 turns the effect off. In Play with Scene Layers on a high-density screen, it upscales to the view's size and the result is stretched to the device's pixels; Scene Layers stay at the device's resolution. Stays off while **Upscaling** is **Pixelated**, even when a scene turns it on. |

Reflections, volumetric fog and [Screen-Space Shadows](shadows.md#screen-space-shadows) share one extra depth pass. With Screen-Space Shadows, and in the editor's Scene view, it draws every visible object once more. In a game without them it starts from the depth the scene already drew, and draws again only see-through objects and those that can reflect. Ambient occlusion on its own needs no such pass.

Reflections cost nothing until a Material that can reflect has loaded in the scene, and almost nothing while no surface in view reflects. A Material can reflect when its **Metallic** is above 0 or its **Specular** above 0.5, or when either comes from a parameter, a texture or other nodes. A **Metallic** parameter at 0 costs nothing until a script raises it; the reflection then shows at once. The first Material that can reflect to load during Play makes the view prepare its effects again, so load it with the scene where you can.

Ambient occlusion, reflections and volumetric fog are applied to the image together, in one full-screen pass. Reflections show the scene as it was before ambient occlusion darkened it, so a reflected crease or contact is not darkened in the reflection.

In **Scene Linear**, **Bloom** takes its glow from the scene with its fog, before occlusion and reflections: a lamp inside fog glows as dimly as the fog shows it, and a reflection of a bright light adds no glow of its own. In **Display Space** and CEL, Bloom sees the image with all three effects applied.

For **Color Grading**, use a horizontal strip of square slices, such as 256×16 or 1024×32. Open the Texture and set **Usage** to **Color Grading LUT** so it stays uncompressed.

## Scene overrides

A scene can change any project effect for itself, such as turning off Volumetric Fog indoors or raising Exposure at night.

1. Open the scene and clear the selection so the **Inspector** shows the scene's settings.
2. Expand **Post-Processing**. Each field shows the project value it follows. To find one, type part of its name in **Filter Properties**, with several words in any order: only the fields that match stay, and a setting of an effect that is off leads you to the switch of that effect. When no single field holds every word but the fields of a section do together, such as **vignette bloom**, the whole section shows.
3. Edit a field to change it for this scene only. It gets its full color and a **Reset** button, which makes it follow the project again.

A number or color you change, such as **Bloom Weight**, shows in the Scene view as you change it. Turning an effect on or off, picking another mode or LUT, or changing **Occlusion Samples**, **Reflection Steps**, **Volumetric Steps**, **Volumetric Light Limit**, **Bloom Kernel**, **Bloom Scale**, the **Render Scale** of FSR Upscaling or the **Resolution Scale** of occlusion, reflections or volumetric fog shows **Updating Rendering** for a moment.

Fields you do not override keep following Project Settings, so later project changes still reach the scene. A scene that turns an effect on or off hides or shows that effect's settings, whatever the project says. Scripts that change effects for the session apply on top of the scene's overrides.

## Color Pipeline

| Setting | Description |
| --- | --- |
| **Color Pipeline** | **Display Space** or **Scene Linear**. Scene Linear renders PBR in high dynamic range, then applies the settings below. CEL stays in display space. New 3D projects start in Scene Linear; 2D and Pixel Art Optimized projects start in Display Space, which keeps sprite colors exactly as drawn. |
| **Tone Mapping** | **None**, **Standard**, **ACES** or **Neutral** (default). Scene Linear only. **Neutral** keeps colors and their saturation and only softens the brightest highlights; **ACES** is darker and shifts hues; **Standard** looks flatter. Switching to Scene Linear picks **Neutral** if Tone Mapping was **None**. |
| **Exposure** | Brightness multiplier before tone mapping. Default 1. |
| **Contrast** | Contrast curve strength. 1 changes nothing. A new 3D project starts at 1.2, which sets lit and shaded sides further apart. |
| **White Balance** | Corrects the color of the scene lighting, with **Temperature (K)** (6500 is neutral) and **Tint**. |

Vignette and Color Grading apply in both pipelines.

## Quality

Post-processing cost follows the **Post-Processing** group in **Engine Settings > Scalability**, which belongs to this device.

| Level | Post-Processing Resolution Scale | Anti-Aliasing Quality | Allow Ambient Occlusion | Allow Reflections | Allow Volumetric Lighting | Ambient Occlusion Detail | Volumetric Detail |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Low | 0.75 | Low | Off | Off | Off | Reduced | Reduced |
| Medium | 1 | Medium | On | On | Off | Reduced | Reduced |
| High | 1 | High | On | On | On | Reduced | Reduced |
| Ultra | 1 | High | On | On | On | Full | Reduced |

An **Allow** switch never turns an effect on; the effect also has to be on in **Post-Processing**. **Post-Processing Resolution Scale** applies to passes marked **Scalable**, and multiplies the Resolution Scale of occlusion, reflections and volumetric fog, which never draw below a quarter of the view's width and height.

The two **Detail** settings choose how much of an effect's work the level runs. **Full** runs what the project asks for. **Reduced** keeps the effect's look while doing less:

| Setting | Reduced |
| --- | --- |
| **Ambient Occlusion Detail** | Two thirds of **Occlusion Samples** (the default 16 become 11), smoothed by one blur pass instead of two. |
| **Volumetric Detail** | Half of **Volumetric Steps** (the default 24 become 12), at half the **Volumetric Resolution Scale**, but never below a quarter of the view's width and height. Every level uses it, since **Full** costs more and hardly looks different. |

The project's own values keep their meaning: a level scales them, so raising **Occlusion Samples** raises them on every level.

## Anti-aliasing

Anti-aliasing smooths the jagged edges of geometry in the Scene Viewport, Play, Preview Build and exported games. Two settings decide it:

- **Anti-Aliasing Method**, in **Project Settings > Rendering > Pipeline**, is the technique your project uses: **MSAA** (the default), **FXAA** or **Off**.
- **Anti-Aliasing Quality**, in the **Post-Processing** group of **Engine Settings > Scalability**, is how much this device spends on it: **Low**, **Medium** or **High**.

| Method | Low | Medium | High |
| --- | --- | --- | --- |
| **MSAA** | FXAA | MSAA 2x | MSAA 4x |
| **FXAA** | FXAA | FXAA | FXAA |
| **Off** | Off | Off | Off |

- **MSAA 4x** draws each pixel of the scene from four samples: edges are smooth and the image stays sharp and still. **MSAA 2x** takes two samples: cheaper, a little less smooth. **FXAA** draws one sample per pixel, then blurs edges in a full-screen pass: cheapest, slightly soft.
- With the method at **FXAA** or **Off**, Anti-Aliasing Quality has no effect, and Scalability says so under the setting.

- Under MSAA, Materials with **Blend Mode** set to **Masked** use alpha-to-coverage: the edges of their cut-outs, such as leaves and fences, are smoothed like geometric edges. Sprites and tiles keep crisp pixel-art cut-outs: their textures are sampled without filtering, so there is no soft edge to smooth.
- MSAA costs GPU memory and time in proportion to the samples. Lower it first on a device that struggles.
- Effects that read the scene's depth, such as water and Screen-Space Shadows, see one real surface depth at every pixel, never a blend of the surfaces along an edge.
- Render Target Captures, previews and thumbnails always draw one sample per pixel.
- With **Upscaling** set to **Pixelated** (see [Graphics](index.md)), the world draws with no anti-aliasing, whatever the method and quality say, so pixel art keeps hard edges. **Anti-Aliasing Method** shows a note while that holds.
- With [Pixel Art](pixel-art.md) on, the world draws with no anti-aliasing and without **FSR Upscaling** either: its game pixels are hard. Both settings show a note while that holds.
- Devices that cannot multisample, or support fewer samples, draw with what they support.
- Changing the method or quality while a game runs keeps the last image on screen for a moment while the view rebuilds.
- In Play, `antialiasing method msaa`, `fxaa` or `off` overrides the method for the session and `quality postprocessing antialiasing low`, `medium` or `high` sets the quality; `quality reset` returns to the starting values.

## Scene passes

Add your own full-screen effects to a scene with post-process Materials.

1. Create a [Material](../assets/material.md) and set its **Domain** to **Post-Process**. Read the rendered image with [Scene Color](../scripting/material/scene-color.md), [Scene Depth](../scripting/material/scene-depth.md) or [Scene Normal](../scripting/material/scene-normal.md), and finish at [Post-Process Output](../scripting/material/post-process-output.md).
2. Open the scene and clear the selection so the **Inspector** shows the scene's settings.
3. Under **Post-Process Passes**, choose **Add Pass** and pick the Material or a Material Instance of it.
4. Use **Enabled** to switch a pass off, and **Scalable** to let quality settings lower its resolution.

Passes run from top to bottom. If a pass needs a buffer the device cannot provide, only that pass is skipped.

## Scene Layer passes

Scene Layers draw after the world and its post-processing, so a scene's passes never touch them (a [Layer Component](../components/layer-component.md) in World space draws on a panel in the world, which they do). To post-process the HUD, open **Project Settings > Rendering > Scene Layer Post-Processing** (or the **Inspector** of any Scene Layer, which shows the same list) and add passes there. Every layer draws into one image, the passes run over it once, and the result is blended over the world. These passes always run at full resolution. See [Scene Layer post-processing](../scenes/scene-layers.md#scene-layer-post-processing).

To post-process only part of a layer, add a [Post-Processing Panel](../components/post-processing-panel.md) and give it a post-process Material. The Material runs over the actors under the panel, cut to its rectangle, and the Scene Layer passes still run over the whole result afterwards.

## From scripts

- [Set Rendering Effects](../scripting/class/set-rendering-effects.md) changes the color pipeline, tone mapping, exposure, contrast, bloom and vignette for the session. [Set Anti-Aliasing Method](../scripting/class/set-anti-aliasing-method.md), [Set Anti-Aliasing Quality](../scripting/class/set-anti-aliasing-quality.md) and [Set Vignette Color](../scripting/class/set-vignette-color.md) change one setting.
- [Set Post-Processing Quality](../scripting/class/set-post-processing-quality.md) changes the Post-Processing quality group.
- To animate a Post-Processing Panel's Material, get its **Material Object** variable with **Get Material Object** and use the same Set Material Parameter nodes.
- To animate a scene pass, copy its **Entry ID** (the **#** button beside the pass's Material), get its Material with [Get Post-Process Entry](../scripting/class/get-post-process-entry.md), then use [Set Material Float Parameter](../scripting/class/set-material-float-parameter.md), [Set Material Vector2 Parameter](../scripting/class/set-material-vector2-parameter.md), [Set Material Vector3 Parameter](../scripting/class/set-material-vector3-parameter.md), [Set Material Vector4 Parameter](../scripting/class/set-material-vector4-parameter.md) or [Set Material Color Parameter](../scripting/class/set-material-color-parameter.md).
- [Register Scene Post-Processing](../scripting/class/register-scene-post-processing.md) adds a post-process Material to the current scene while the game runs, and [Unregister Scene Post-Processing](../scripting/class/unregister-scene-post-processing.md) removes one. [Register Scene Layer Post-Processing](../scripting/class/register-scene-layer-post-processing.md) and [Unregister Scene Layer Post-Processing](../scripting/class/unregister-scene-layer-post-processing.md) do the same for the passes every Scene Layer shares. Both Register nodes return the new pass's Material Object as **Pass**, so you can set its parameters without an Entry ID.

## Editor preview

To skip post-processing while you edit, turn off **Post-Processing** in **Engine Settings > Viewport > Rendering Overrides**. This affects only the editor and Play preview; exported games are unchanged. **Reset** turns it back on.
