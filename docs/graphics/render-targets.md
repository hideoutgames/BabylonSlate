# Render Targets

Render targets capture the scene from a second viewpoint into a texture, for security monitors, mirrors, minimaps and depth or normal effects.

For a flat mirror that reflects from the player's own view, use the [Mirror](../components/mirror.md) component instead: it needs no Render Target, follows the current camera every frame, and its Material can distort the reflection with a [Mirror Reflection](../scripting/material/mirror-reflection.md) node. A Render Target Capture shows a fixed lens, which suits monitors and minimaps.

## How the pieces fit

| Piece | Role |
| --- | --- |
| [Render Target](../assets/render-target.md) asset | The image to capture into: its **Render Mode**, **Width** and **Height**. |
| [Render Target Capture](../components/render-target-capture.md) component | A lens in the scene that renders into a Render Target. |
| [Render Target Texture](../assets/render-target-texture.md) asset | Lets Materials sample a Render Target like any Texture. |

## Set up a capture

1. In the **Content Browser**, create a **Render Target** and a **Render Target Texture** (both in the **Rendering** group of the **New Asset** menu).
2. Open the Render Target Texture and set its **Render Target**.
3. Open **Place Actors > Environment > Render Target Capture**, and pick the Render Target in the component's **Render Target** field. Aim the actor like a camera.
4. In a Material, sample the Render Target Texture with a [Texture Sample](../scripting/material/texture-sample.md) or [Texture Parameter](../scripting/material/texture-parameter.md) node, and assign the Material to a mesh.

A Render Target Capture never becomes the player's camera. Selecting one shows its view frustum and a small preview of its lens in the viewport.

## Render Target settings

| Setting | Default | Description |
| --- | --- | --- |
| **Render Mode** | Scene Color | **Scene Color** captures the lit scene. **Depth Pass** stores depth along the capture's view, evenly from **Near Clip** (0) to **Far Clip** (1). **World Normal** stores surface directions, each axis from -1 to 1 as a color from 0 to 1. |
| **Width**, **Height** | 512 × 512 | Size in pixels, 1 to 4096. |

Depth Pass and World Normal skip lighting and post-processing, and leave out translucent surfaces, particles and Decals. Scene Color follows the capture's [Quality](#quality).

## Capture settings

| Setting | Default | Description |
| --- | --- | --- |
| **Render Target** | None | The Render Target to fill. |
| **Quality** | Fast | **Fast** draws a lightweight pass. **High Quality** renders like a camera at the capture and leaves the screen effects to the camera that shows the image. **Full Quality** also applies them. See [Quality](#quality). |
| **Enabled** | On | Turns capturing on or off. |
| **Capture Every Frame** | On | Off stops automatic captures, so scripts decide when to capture. |
| **Update Rate** | Every Frame | In Play, how often Capture Every Frame captures: every frame, every 2nd or every 4th frame. Skipped frames keep the last image. See [Update rate](../components/render-target-capture.md#update-rate). |
| **Capture Only Actors** | Off | Captures only the actors in **Capture Actors**. An empty list captures nothing. |
| **Field of View** | 60 | Lens angle in degrees, 1 to 179. |
| **Near Clip**, **Far Clip** | 10, 100,000 | Capture range in centimetres. |

Captures never include editor helpers.

## Quality

**Quality** decides how a capture draws a Scene Color target. Depth Pass and World Normal targets ignore it.

| Quality | What it draws | Cost |
| --- | --- | --- |
| **Fast** | The lit scene with fog and particles. Water is see-through, without refraction or screen-space reflections. No [Decals](../components/decal.md), post-processing, screen effects such as bloom, anti-aliasing or ambient occlusion, or outlines. Animated characters and particles show the previous frame. Shadows come from the main camera's shadow maps: sun shadows are fitted to the main camera's view, so they can be missing or wrong where the capture looks elsewhere. | The captured meshes drawn once more each captured frame. |
| **High Quality** | What a camera at the capture draws this frame, before the screen effects: sun shadows from its own shadow maps, fitted to the capture's view, water refraction and screen-space reflections, Decals, ambient occlusion, volumetric lighting, Screen-Space Shadows, Outline components and CEL outlines, and the same sorting of see-through and cut-out surfaces. It leaves out Tone Mapping, Exposure, Contrast, White Balance, Vignette, Color Grading, Bloom and the scene's post-process Materials: the camera that shows the image on a surface in the world applies them once, as it does to everything around it. | As Full Quality. |
| **Full Quality** | What a camera at the capture shows this frame: sun shadows from its own shadow maps, fitted to the capture's view, water refraction and screen-space reflections, Decals, the scene's post-processing and screen effects, Outline components and CEL outlines, and the same sorting of see-through and cut-out surfaces. | About a second camera each captured frame: its draws, its own sun shadow maps (every cascade drawn again, or one cascade for a target of 512 × 512 or smaller), water and screen effects, plus GPU memory for its own images and shadow maps. |

High and Full Quality captures still differ from the main camera in a few ways:

- [Portals](../components/portal.md) show the view from the capture's own place.
- Water shows its screen-space or sky reflection instead of a planar mirror.
- When more lights want to shine than the device allows, the main camera decides which ones light the scene.
- Point and spot light shadows come from the main camera's shadow maps. The main camera also decides which point and spot lights get shadows, and their shadows use its **Near Clip**. Otherwise they don't depend on where a camera looks.
- A capture no wider or taller than 512 pixels draws one sun shadow cascade over its whole shadow range, where the main camera draws several: up close its sun shadows are softer than the main camera's.
- When the device's rendering memory is short, a capture's own sun shadow maps can be smaller (blurrier) than the main camera's. When even the smallest doesn't fit, the capture uses the main camera's until memory frees up; those can be missing or wrong where the capture looks elsewhere.

A new capture is Fast. For a few small monitors that must look like the game, such as a security camera over water:

- Choose **High Quality** for an image shown on a surface in the world, such as a monitor, a screen or a window. The camera looking at it applies the screen effects once, so the monitor matches the scene around it.
- Choose **Full Quality** for an image that must already be finished, such as one a [Scene Layer](../scenes/scene-layers.md) shows on screen, since Scene Layers draw after the screen effects. On a monitor in a Scene Linear project, a Full Quality image is tone-mapped and exposed twice: once in the capture and once by the camera looking at it.

High Quality and Fast store display color: highlights brighter than white are clipped before the camera looking at the monitor applies its tone mapping, so very bright areas look flatter on the monitor than in the scene. After switching, a High or Full Quality capture prepares its shaders first, so its target keeps the previous image for a moment.

## Keep captures cheap

- Capturing every frame costs a second scene render each frame, and High and Full Quality cost about as much as a second camera. For a picture that can lag a little, set **Update Rate** to Every 2nd or Every 4th Frame. For a picture that rarely changes, turn off **Capture Every Frame** and call [Capture Render Target](../scripting/class/capture-render-target.md) when you need a new image: the capture draws nothing in between. Until the first capture, the target is transparent.
- With sun shadows on, each High or Full Quality capture draws its own sun shadow maps every captured frame and keeps them in GPU memory, as much as the main camera's, or one cascade's worth for a target of 512 × 512 or smaller. Lower **Shadow Cascades** or **Directional Map Size** in the [shadow settings](shadows.md#shadow-settings) to make them cheaper.
- Keep High and Full Quality Render Targets at 512 × 512 or smaller, and use only a few of these captures at once.

In the editor viewport, a capture with Capture Every Frame off stays transparent: on-demand captures run only in Play and exported games.

## Gotchas

- A Depth Pass image looks black at the default **Far Clip** of 1 km, where a wall 5 m away is only 0.005. Set the capture's Far Clip to the depth you need to tell apart.
- A Material preview shows Render Target Textures as black, because the preview has no scene to capture.
- When a capture sees a surface that shows its own output, that surface shows the previous capture.
- Large or many render targets use GPU memory. Keep sizes as small as the effect allows.

## From scripts

Each capture setting except **Quality** has a Get and Set node, such as [Set Capture Enabled](../scripting/class/set-capture-enabled.md), [Set Capture Every Frame](../scripting/class/set-capture-every-frame.md), [Set Capture Field of View](../scripting/class/set-capture-field-of-view.md), [Set Capture Only Actors](../scripting/class/set-capture-only-actors.md), [Set Capture Actors](../scripting/class/set-capture-actors.md) and [Set Capture Render Target](../scripting/class/set-capture-render-target.md). [Get Render Target Mode](../scripting/class/get-render-target-mode.md) and [Get Texture Render Target](../scripting/class/get-texture-render-target.md) read the assets.
