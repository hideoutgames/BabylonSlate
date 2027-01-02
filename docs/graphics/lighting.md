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

## Light from glowing Materials

A Material's **Emissive** makes a surface glow. To have it light what is near it too, turn on **Emit Light** in the [Material](../assets/material.md#settings)'s settings. Every object that uses the Material then gives off light, and so do objects that use a Material Instance of it. Hundreds of them cost the GPU about as much as one.

1. Open a Surface Material and click an empty spot of its graph, so the **Inspector** shows its settings.
2. Turn on **Emit Light**.
3. Leave **Light Color** on **From Emissive**, or choose **Custom** and pick a color.
4. Set how strong the light is and how far it reaches with **Light Intensity** and **Light Range**.

Large and bright objects give off more light than small and dim ones, and a long tube lights along its whole length.

### The light's color

**From Emissive** works while fixed colors, numbers and parameters decide the Emissive, multiplied, added or subtracted. A Material Instance that changes such a parameter, or a node such as [Set Material Color Parameter](../scripting/class/set-material-color-parameter.md), changes the light with it. An Unlit Material lights with its Base Color as well.

Emit Light cannot read any other Emissive: one with a texture, Time or UV in it, or a Global Parameter, or any other math. The Inspector then says so, and the objects give off no light. Choose **Custom** there. A flicker made with Time does not reach the light: to have both flicker, set a parameter from a script or a Timeline.

### What it does and does not do

- **No shadows:** the light passes through walls and floors. Keep **Light Range** short inside buildings. Behind a wall thinner than about a metre some light shows even where the wall faces away from the object.
- **No highlights:** a shiny floor shows no reflection of the lamp from it. [Real-Time Reflections](post-processing.md) and [Bloom](post-processing.md) show the glowing surface itself.
- **Soft:** light within a metre of a small object blurs.
- Where shadows, highlights or a sharp pool of light matter, place a [Light](../components/light.md) at the object instead, or as well.
- **Around the camera only:** it reaches about 38 m ahead of the camera, 22 m behind it and 30 m to its sides, and 14 m above and below it, and fades out over the last 4 m. A camera more than about 20 m above the ground sees objects glow without lighting it. Mirrors, Portals, Reflection Probes and Render Targets show the same light, so what they see far from the camera stays dark, such as a distant room behind a Portal.
- Meshes and Models give off light. Foliage, particles, Sprites, Tilemaps, Landscapes, water, decals and Scene Layers do not. Every lit surface in the world receives it, in PBR and in CEL.
- **In steps when many change at once:** each frame has a fixed amount of work for lights that move or change their color, near ones first. Up to about 25 such objects at the default **Light Range** follow smoothly. With a longer range it is fewer: at 10 m the light of 8 pulsing objects changes about every third frame, and that of 25 or more, or of 8 that move, in visible steps. Objects that stay as they are cost nothing, however many.
- After the camera jumps far, or goes through a Portal to a distant place, the light is dark for a moment and then comes up.

### When a Scene has it

A Scene draws this light when a Material with Emit Light on belongs to it as it loads: on a placed object, or on a Class it may spawn. When a script brings the first such Material later, its objects glow but light nothing, and the log says so once. The same happens when a [streamed Scene](../scenes/streaming.md) brings the first one. Place one object with it in the Scene the game loads, or spawn its Class with **Preload Class** on.

It needs one of the textures a lit Material can read. Where a game uses it, a Material that reads more than 9 textures (8 with Contact Hardening shadows) is drawn without this light. An Environment Sample, Scene Color or Scene Depth counts as one, a Mirror Reflection as two and the water nodes as up to eight. **Packaging** and the log name such Materials.

**Engine Settings > Scalability > Allow Emissive Light** is on at Medium, High and Ultra, and off at Low, where every pixel's work counts most on a budget phone. Off, the objects still glow.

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
