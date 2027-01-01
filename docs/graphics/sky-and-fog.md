# Sky and Fog

A Skybox surrounds the scene with a daylight sky or a cubemap, distance fog fades far objects into the sky or a color, and volumetric fog adds light scattering and local fog banks.

## Background color

Every scene has an **Environment** color in **Scene Settings** (in the **Inspector** with nothing selected). It fills the background wherever no Skybox or geometry covers it, in the viewport in 2D and 3D and in Play. A **Basic 3D** project's scene uses a horizon blue, so deleting its Skybox does not leave a black screen. A new Scene and a **Blank** project's scene start black.

## Skybox

A **Basic 3D** project's scene includes a locked **Skybox** actor; a new Scene has none. To add one, open **Place Actors > Environment > Skybox**, or add a **Skybox** component with **Add Component > Rendering**. Its **Sky** setting chooses what it shows:

- **Atmosphere** (the default) works out how sunlight scatters in the air. The sky takes its height, color and brightness from the scene's sun light, so rotating the light changes the time of day.
- **Cubemap** shows six pictures, one per face of a cube.

| Setting | Default | Description |
| --- | --- | --- |
| **Haze** | 1 | Atmosphere. Dust and moisture in the air, 0 to 10. 1 is a clear day. |
| **Clouds** | 1 | Atmosphere. How much of the engine's cloud pictures shows, 0 to 1. |
| **Ground Color** | Bluish grey | Atmosphere. The color below the horizon, which also tints the light the ground bounces back up. Distance fog covers it in the view. |
| **Size** | 100,000 | Cubemap. Edge length of the sky cube, in centimetres, 100 to 1,000,000 (1 m to 10 km). |
| **Positive X** … **Negative Z** | Engine Default | Cubemap. One Texture per cube face. An empty face uses the engine's sky picture. |

- An Atmosphere surrounds the camera and ignores its actor's transform. A Cubemap follows its actor's position, rotation and scale: rotate the actor to turn the sky.
- It always draws behind the scene, even beyond the camera's **Far Clip**.
- It cannot be picked in the viewport; select it in the **Outliner**. The default Skybox is locked, so unlock it there before you edit it.
- It does not cast shadows. [Distance fog](#distance-fog) lies over an Atmosphere at the horizon; a Cubemap receives no fog. With the scene's **Environment Source** set to **Skybox**, as in a new 3D scene, it also lights and reflects in surfaces. See [environment lighting](lighting.md#environment-lighting).

See [Skybox](../components/skybox.md) for the full component reference.

## Make skybox faces with Skybox Creator

A [Skybox Creator](../assets/skybox-creator.md) cuts one cross-layout image into six face Textures.

1. In the **Content Browser**, create a **Skybox Creator** (it is in the **Rendering** group of the **New Asset** menu). It opens at once.
2. Choose **Pick Texture** and pick a Texture laid out as a 4×3 cube cross.
3. Drag the Texture to line up the **Up**, **Left**, **Front**, **Right**, **Back** and **Down** cells.
4. Choose **Create Skybox Textures**. The status shows how many of the 6 faces were created.
5. Set the Skybox's **Sky** to **Cubemap** and assign the new Textures to its face slots.

Skybox Creator does not convert panoramic (equirectangular) images.

## Distance fog

Distance fog is set per scene in **Scene Settings**. A new 3D scene, and a **Basic 3D** project's, starts with a clear day's haze: it shows on nothing within about a hundred metres, and turns ground a kilometre away into sky.

| Setting | Default | Description |
| --- | --- | --- |
| **Fog** | On in 3D | Turns distance fog on. 2D scenes start with it off. |
| **Fog Mode** | Exponential Squared in 3D | **Linear** fades between Start and End. **Exponential** and **Exponential Squared** use Density; Exponential Squared leaves nearby objects clear and builds up faster far away. |
| **Match Sky** | On | With an **Atmosphere** sky, fog takes the horizon's own color, brighter towards the sun, and follows it as the sun moves. Without a visible one, or with this off, fog uses **Fog Color**. |
| **Fog Color** | Black | The color far objects fade to. A **Basic 3D** project's scene uses a light sky blue, which shows once its Atmosphere is gone or Match Sky is off. |
| **Fog Start**, **Fog End** | 0, 10,000 | Linear only. Distances from the camera, in world units (centimetres): the default ends at 100 m. |
| **Fog Density** | 0.000015 in 3D | Exponential modes only, per world unit (0.0015 per metre). Higher values hide nearer objects. 0 shows no fog. |

The horizon of an **Atmosphere** is hazy too: the sky fades into the fog's color, its own with **Match Sky** on or else **Fog Color**, over about the lowest 7 degrees, and with Match Sky higher up beside a low sun. Far ground and the sea then end without a line. Keep Fog Color close to the sky's own colors, or it shows as a band. The haze is as strong as the fog on ground at the camera's **Far Clip**: thin fog leaves the sky nearly clear. The editor's 3D viewport sees 10 km and a Camera 1 km by default, so thin fog looks stronger at the horizon in the editor than in Play, on the ground and in the sky alike. Reflection Probes and the light the sky gives do not change with this haze.

Every surface fades alike: Materials, water, 3D Text and sprites take the same amount of fog at the same distance, and what you see through water keeps its own fog only. A surface with the **Additive** or **Multiply** Blend Mode fades out instead, without the fog's color: far away it adds nothing, or darkens nothing.

Scene Layers (2D overlays) are never fogged, and neither is a 2D view: the scene's [Layer Camera](cameras.md#layer-camera) in Play and the editor's 2D viewport.

## Volumetric fog

Volumetric fog is lit by directional, point and spot lights, so light shafts show through it. Its controls are in **Project Settings > Rendering > Post-Processing > Volumetric Fog** and apply to both scene-wide fog and Fog Volumes.

| Setting | Default | Description |
| --- | --- | --- |
| **Scene-Wide Fog** | Off | Fills the whole scene with lit fog. |
| **Scene-Wide Fog Density** | 0.00003 | Fog thickness per world unit (0.003 per metre) at and below **Fog Height**. The default adds a light haze that builds with distance; values around 0.0001 and above veil nearby objects too. |
| **Fog Height** | 0 | World height below which scene-wide fog is at full density. |
| **Fog Height Falloff** | 0.001 | How fast scene-wide fog thins above **Fog Height**, per world unit: at 0.001 it halves about every 700 units (7 m). 0 keeps it the same at every height. Higher values keep fog low, in valleys and over water. |
| **Volumetric Intensity** | 1 | Brightness of scattered light. 0 removes beams but keeps the darkening. |
| **Volumetric Distance** | 5000 | How far from the camera scene-wide fog is sampled, in world units (50 m). Fog Volumes are fogged up to the nearest surface at any distance, and lights near them still light them. |
| **Scattering Anisotropy** | 0.2 | Positive values strengthen beams when looking toward a light. |
| **Volumetric Resolution Scale** | 0.5 | Lower values cost less and look softer. Every quality level draws fog at half this scale, unless you set **Volumetric Detail** to **Full** ([Quality](post-processing.md#quality)), and never below a quarter of the view's width and height. The default is therefore the lowest that changes anything: raise it for sharper fog. |
| **Volumetric Steps** | 24 | More steps reduce banding, at a higher cost. In a scene with Fog Volumes and Scene-Wide Fog on, half the steps go to each. Every quality level takes half of the steps, unless **Volumetric Detail** is **Full**. |
| **Volumetric Light Limit** | 4 | Lights that contribute, 1 to 4: the directional light, then the point and spot lights nearest the camera. Without Scene-Wide Fog, only those that reach a Fog Volume in view count. Fill and area lights never contribute. |

- Fog shows only the light that reaches it: where no directional, point or spot light does, it darkens what is behind it and stays black.
- Light colors tint the fog. Turn on **Cast Shadows** on a light for beams that are blocked by objects.
- Scene-wide fog runs only where the Post-Processing quality allows it: **Allow Volumetric Lighting** is on at High and Ultra, and off at Medium, the level a device starts at. Fog Volumes always render.
- Distance fog and volumetric fog can be on together.

## Fog Volumes

A [Fog Volume](../components/fog-volume.md) adds fog inside a box or sphere, independently of Scene-Wide Fog. Add one with **Place Actors > Environment > Fog Volume**.

| Setting | Default | Description |
| --- | --- | --- |
| **Shape** | Box | **Box** or **Sphere**. |
| **Size** | 1000, 1000, 1000 | Full size along local X, Y and Z, in centimetres. Actor scale also applies. |
| **Density** | 0.001 | Fog added inside the volume, per world unit (0.1 per metre). Overlapping volumes add together. |
| **Edge Falloff** | 0.2 | Soft edge as a fraction of the half-size. 0 is a hard edge; 1 fades from the centre. |

Up to eight nearby visible Fog Volumes contribute at once.

## From scripts

[Set Scalability Preset](../scripting/class/set-scalability-preset.md) changes whether scene-wide volumetric fog may run in the current session: **High** and **Ultra** allow it, **Low** and **Medium** do not.
