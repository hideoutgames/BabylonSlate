# Lighting

Lights, environment lighting and the light budget decide how lit surfaces look in the viewport, in Play and in exported games.

## Add a light

1. Open **Place Actors**.
2. Under **Lights**, pick **Point Light**, **Directional Light**, **Spot Light** or **Hemispheric Fill**.

You can also select an actor and use **Add Component > Rendering** to add **Light**, **Rectangular Area Light** or **Hemispheric Fill Light**. For 2D games, **Place Actors > 2D** has **2D Point Light** and **2D Global Light** ([2D Light](../components/light-2d.md)).

A **Basic 3D** project's scene already contains a warm **Directional Light** with **Cast Shadows** on, a Skybox that also provides [environment lighting](#environment-lighting), and a Camera. The light starts about 45° above the horizon and to the left of the camera, so surfaces facing the camera are well lit and their shadows stay crisp. A **Directional Light** you place from **Place Actors** starts as the same sun. A PBR scene with no lights and no environment lighting renders dark, including meshes with no Material, which draw a [grey checker](models.md#materials) only while a light reaches them. A new Scene and a **Blank** project's first scene are empty: place a **Directional Light** and a [Skybox](../components/skybox.md) for daylight before you place meshes.

## Light types

| Type | Use it for | Notes |
| --- | --- | --- |
| [Light](../components/light.md), Point | Bulbs, torches | Lights in all directions up to **Range**. |
| [Light](../components/light.md), Spot | Lamps, headlights | A cone set by **Inner Angle** and **Outer Angle**, up to **Range**. |
| [Light](../components/light.md), Directional | The sun or moon | Parallel light from one direction. Position does not matter. |
| [Hemispheric Fill Light](../components/hemispheric-fill-light.md) | Soft sky and ground fill | **Color** from above, **Ground Color** from below. Never casts shadows. |
| [Rectangular Area Light](../components/area-rect-light.md) | Windows, screens, light panels | **Width** by **Height** emitter. Unshadowed, so it lights through walls. |
| [2D Light](../components/light-2d.md) | 2D torches, lamps and ambient light | Lights only Sprites and Tilemaps whose **Shading Mode** is **2D**; 3D lights do not light those. See [2D lighting](../2d/index.md#2d-lighting). |

Spot, directional and area lights shine along the actor's forward (+Z) axis: rotate the actor to aim them. Scale does not change a light; use **Range** instead.

::: warning
Only one directional light lights a scene at a time: the first enabled one in the scene. Other directional lights stay off and show a red icon.
:::

## Light settings

| Setting | Description |
| --- | --- |
| **Color**, **Intensity** | New lights use white at intensity 1; a placed Directional Light starts warm at intensity 4, as bright as daylight. **Light Kind** switches between Point, Spot and Directional. |
| **Cast Shadows** | Off for new lights, on for a placed Directional Light. See [Shadows](shadows.md). |
| **Shadow Priority** | Which lights keep their shadows when the shadow budget is full. |
| **Range** | Point and spot only, in centimetres. Default 1000 (10 m). Light falls off with the square of the distance and fades to nothing at Range, on every surface in PBR and CEL. |
| **Inner Angle**, **Outer Angle** | Spot only, in degrees. Defaults 30 and 45. |

For a textured **Rectangular Area Light**, pick a Texture in **Emission Texture**. The editor prepares its emission data automatically; the light stays off until it is ready.

### Lighting a large area with one lamp

Because a point or spot light falls off with the square of the distance, a far surface needs a much higher **Intensity**: a surface 10 m away gets a hundredth of the light of one 1 m away. To light a surface as an Intensity of 1 lights it from 1 m, set Intensity to about the square of the distance in metres, and keep **Range** well past that surface, because the light also fades towards Range.

| Range | Intensity for the same brightness halfway to Range |
| --- | --- |
| 1000 (10 m) | 28 |
| 3000 (30 m) | 260 |
| 7000 (70 m) | 1400 |
| 10000 (100 m) | 2800 |

The Intensity slider stops at 16. Type a higher value in the number field beside it, or drag the number; Point and Spot accept up to 100000. Surfaces close to such a lamp are very bright, so place it high or away from walls.

## Light icons

Light icons in the viewport show each light's state:

- **White**: working as configured.
- **Yellow**: limited. The light is over the light budget or the device's light capacity, or its requested shadows are unavailable.
- **Red**: disabled, or intensity is 0.

## Light budget

Each scene can light a limited number of local (point, spot and area) lights at once. Set it in **Engine Settings > Scalability**, for this device:

- **Local Light Budget Mode**: **Auto** follows the Lighting quality level (6, 32, 64 or 256 lights from Low to Ultra). **Manual** lets you set **Local Light Budget**.
- The directional sun and one fill light use separate slots.
- The device's GPU can lower the budget further.

When more local lights are on than the budget allows, Haptic keeps the lights nearest the camera and switches the rest off until the camera moves closer to them. Disabled lights and lights with zero intensity do not count. Their **Enabled** setting is not changed.

Turning lights on or off, adding, moving or removing them, and starting or stopping their shadows never builds a new shader, so each change shows in the next frame. Each device also has a light capacity: up to 32 point, 16 spot, 4 area and 4 directional lights at once, plus one fill, the same on phones and tablets as on desktops. Lights past it show a yellow icon.

## Environment lighting

Image-based lighting lights and reflects surfaces with the colors around them. Open the scene and clear the selection so the **Inspector** shows the scene's settings, then choose an **Environment Source**:

| Environment Source | Lights the scene from |
| --- | --- |
| **None** | Nothing. Only lights reach surfaces. |
| **Skybox** | The scene's Skybox. New 3D scenes start here. |
| **Texture** | A prefiltered environment cube you pick in **Environment Texture**. |

With **Skybox**, lighting follows the sky, and nothing needs importing: an **Atmosphere** as its sun moves, a **Cubemap** as you change its faces or rotate its actor. Keep one visible Skybox per scene: when several are visible, only one of them lights it, and a scene with no visible Skybox has no image-based lighting. The sky gives no direct sunlight, so keep a **Directional Light** for sunlight and shadows.

For **Texture**, import a prefiltered environment cube as a `.env` or `.dds` file, or an equirectangular `.hdr` panorama, which Haptic prefilters on import. See [Importing](../editor/importing.md#environment-cubes). It usually gives sharper, brighter reflections than a Skybox.

| Setting | Description |
| --- | --- |
| **Image-Based Lighting** | Uses the scene's Environment Source. On by default. |
| **Environment Intensity** | Scales environment lighting. 1 is as bright as the environment itself. A new 3D project starts at 0.8, so shade is deeper and sunlit ground looks less blue. It does not dim a Cubemap sky's own pictures. |
| **Environment Rotation** | Rotation around world Y, in degrees. |
| **CEL Environment Strength** | CEL only. Adds diffuse environment light to the bands. Default 0. |

Inside rooms and caves, add [Reflection Probes](#reflection-probes) so surfaces stop reflecting the outdoor sky.

Project defaults are in **Project Settings > Rendering > Environment Lighting**. In a scene, a field that follows the project is slightly greyed. Edit it to change it there, or choose **Reset** to follow the project again.

## Reflection probes

Environment lighting comes from one sky, so indoor surfaces reflect the outdoors. A [Reflection Probe](../components/reflection-probe.md) captures the static scene around it and lights the surfaces inside its box instead.

1. Open **Place Actors > Environment > Reflection Probe** and drop it in the middle of a room.
2. Set its **Size** to cover the room. Surfaces inside reflect the room, lined up with its walls.

Probes recapture on their own after you stop editing. They light and reflect only through image-based lighting, so the same **Image-Based Lighting** and **Environment Intensity** settings apply.

## CEL shading

When **Render Mode** is **CEL**, **Project Settings > Rendering > CEL Shading** sets the style. Scenes can override each field in the Inspector the same way as environment lighting, and a number or color shows in the Scene view as you change it.

| Setting | Default | Description |
| --- | --- | --- |
| **Shadow Bands** | 3 | Number of light and shade levels, 2 to 8. |
| **Shadow Threshold** | 0.5 | Higher values extend the shaded region. |
| **Shadow Strength** | 0.65 | Darkness of the deepest shade and cast shadows. When a sky lights the scene, shade leans towards that sky's color, by **Light Color Influence**. |
| **Specular**, **Specular Strength**, **Specular Size** | On, 0.2, 0.2 | Stylised highlights from point, spot, directional and area lights; a Hemispheric Fill Light gives none. Strength 0 also turns them off. **Specular Size** is roughly the highlight's radius as a share of a sphere's radius. Highlights fade out as a Material's **Roughness** rises from 0.5 to 1; a fully rough Material shows none. |
| **Light Color Influence** | 1 | How much light color tints surfaces. 0 uses neutral light. |
| **Light Mixing** | Strongest Light | **Strongest Light** keeps the dominant light's color, **Additive** sums lights, **Blend** mixes colors at the strongest light's brightness. |
| **Outlines**, **Outline Color**, **Outline Width** | On, near black, 1.5 px | Silhouette outlines on eligible geometry. Water takes none of its own and hides the outlines of what lies under it. |
| **Outline Distance Fade**, **Outline Fade Start**, **Outline Fade End** | Off, 5,000, 10,000 | Shrinks outlines with camera distance. Distances from the camera, in world units (centimetres): the default fade runs from 50 m to 100 m. The Layer Camera of a 2D view stands at no real distance, so outlines never fade through it. |

A strong light does not flatten the bands: they follow how directly a surface faces it, and at the defaults every surface within 60° of facing a light of intensity 1.5 or more is fully lit. A weaker light reaches fewer bands.

Bands, cast shadow edges and highlights are hard steps, each edge anti-aliased to one pixel at any distance. Outlines follow slanted and curved silhouettes with smooth edges, whatever the anti-aliasing method. Cast shadows always use the cheapest filter in CEL, whatever the shadow quality, since their edge is sharpened anyway.

A highlight shows only where its own light reaches the first lit band, so it follows the light's range, a spot light's cone and cast shadows. It takes the light's color, through **Light Color Influence**, but not its intensity: a brighter light does not give a brighter or larger highlight. The brightest highlight wins where two overlap.

A Hemispheric Fill Light is ambient light in CEL: it is banded across the surface, but it is not mixed into the other lights' bands. It shows where it is brighter than their band (with **Strongest Light**) or adds to it (with **Additive** and **Blend**), so cast shadows stay visible under a fill.

**Emissive** and fog apply to CEL surfaces as they do in PBR. For per-actor outlines, use the [Outline](../components/outline.md) component; see [Geometry](geometry.md#outlines).

**Real-Time Reflections** in **Post-Processing** is one setting for both render modes. With it on, CEL surfaces reflect as their Materials do in PBR: surfaces with **Metallic** above 0 or **Specular** above 0.5 reflect, unlit surfaces never do. A Material reflects from its own **Metallic**, **Specular** and **Roughness** inputs, whether those come from values or textures.

## Control lights from scripts

- [Set Light Enabled](../scripting/class/set-light-enabled.md), [Set Light Color](../scripting/class/set-light-color.md) and [Set Light Intensity](../scripting/class/set-light-intensity.md) change a Light component during Play.
- [Set Lighting Quality](../scripting/class/set-lighting-quality.md) changes the light budget for the session.
- [Set Environment Lighting](../scripting/class/set-environment-lighting.md) and [Set CEL Shading](../scripting/class/set-cel-shading.md) change environment and CEL settings for the session.
