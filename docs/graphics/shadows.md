# Shadows

Real-time shadows come from lights with **Cast Shadows** on and fall on meshes that receive shadows. How they look on your content (their filter, contact hardening, bias and fade) is the project's; their quality and cost are part of each device's [Scalability](../editor/settings.md#scalability). Each scene can override both.

## Turn on shadows

1. Select a light actor and turn on **Cast Shadows** on its [Light](../components/light.md) component. New lights start with it off; the Directional Light in a **Basic 3D** project's scene, and one you place from **Place Actors**, have it on.
2. Check the meshes involved. Each [Mesh](../components/mesh.md) component has **Cast Shadows** and **Receive Shadows**, both on by default.

Point, spot and directional lights can cast shadows. [Hemispheric Fill Light](../components/hemispheric-fill-light.md) and [Rectangular Area Light](../components/area-rect-light.md) never do. Skyboxes and editor helpers neither cast nor receive.

Round models with few faces, such as low-poly trees and rocks, are shaded as smooth when their normals are smooth. Where such a surface turns away from a light, its shadow follows the smooth shape rather than the flat faces, so no hard-edged patches show on it.

## Shadow budget

Shadows have a budget separate from the [light budget](lighting.md#light-budget):

- One directional light can cast shadows. Its shadows cover **Shadow Distance** around the camera.
- A limited number of point and spot lights can cast shadows at once. A point light costs six shadow maps, so it is much more expensive than a spot light.
- When too many lights ask for shadows, lights with a higher **Shadow Priority** win, then the lights nearest the camera. Local lights farther than Shadow Distance plus their Range get no shadow.
- The device can lower these requests to fit its memory. A light whose shadows are unavailable shows a yellow icon in the viewport.
- Phones and tablets get the same shadow limits as desktops at every quality level: the quality level alone sets map sizes, and at **High** and **Ultra** all shadows share one 8192 × 8192 shadow map (256 MiB), as on a desktop. A device whose graphics can't hold a texture that large uses the largest it can. Only a **Directional Map Size** of 8192 differs: see [8192 directional maps](#8192-directional-maps).
- A High or Full Quality [Render Target Capture](render-targets.md#quality) draws its own directional shadows, fitted to its view, each captured frame. Point and spot lights share their shadow maps with the camera.
- [Mirrors](../components/mirror.md) and planar [water](water.md#water-quality) reflections show directional shadows only with **Reflection Shadows** on: see [Shadows in reflections](#shadows-in-reflections).

## Shadow settings

Shadow settings live in two places:

- **Project Settings > Rendering > Shadows** holds how shadows look on your project's content. No quality level changes them, so every device draws them the same.
- **Engine Settings > Scalability > Shadows** holds what shadows cost. These belong to this device: the editor and Play use them, and a game you package or a Preview Build starts with them, unless the project sets its own Shadows in [Packaged Scalability](../publishing/index.md#packaged-scalability).

### Project shadow settings

| Setting | Default | Description |
| --- | --- | --- |
| **Shadow Filter** | PCF | **PCF** softens edges. **Contact Hardening (PCSS)** adds a contact-hardening penumbra, in PBR only; flat ground under the sun stays free of its own shadow. |
| **Contact Hardening Size** | 0.05 | PCSS light size. Larger values widen the penumbra. |
| **Automatic Shadow Bias** | On | Scales directional bias per cascade, with Depth Bias as the minimum, and keeps surfaces a point or spot light meets at an angle free of rings of their own shadow. Landscapes also get a normal offset scaled to the shadow resolution, so sculpted terrain does not shadow itself along its edges. |
| **Shadow Depth Bias** | 0.0001 | Depth offset. High values detach shadows from surfaces. |
| **Shadow Normal Bias** | 0.5 | Sets surfaces back from the light by this much, in world units (centimetres), more the steeper the light meets them. |
| **Shadow Distance Fade** | 0.1 | Fades the far edge over this fraction of the distance. 0 turns fading off. |

### Device shadow settings

The defaults below are the Medium level, which every device starts with.

| Setting | Default | Description |
| --- | --- | --- |
| **Shadows Enabled** | On | Lets eligible lights cast real-time shadows. |
| **Shadow Distance** | 15,000 | Directional shadow coverage around the camera, in world units (150 m), 100 (1 m) or more. A shorter distance gives every shadow in it more detail. |
| **Directional Map Size** | 2048 | Resolution per cascade, 256 to 8192. 8192 needs a 1 GiB shadow map; see [8192 directional maps](#8192-directional-maps). |
| **First Cascade Detail** | Map Size | **Map Size** or **Twice Map Size**: the resolution of the cascade nearest the camera. See [First cascade detail](#first-cascade-detail). |
| **Shadow Cascades** | 4 | Splits directional coverage, 1 to 4, to keep detail near the camera. |
| **Shadow Filter Quality** | Medium | Low, Medium or High. **Low** blends edges over about 3 shadow-map texels, the narrowest smooth edge. **Medium** blends them over about 5 and **High** over about 7, for softer, wider edges at a higher GPU cost, most of it only where a shadow has an edge. Edges keep the same softness in the world near the camera and grow softer with distance, as far shadows have less detail ([how cascades split the distance](#how-cascades-split-the-distance)). Water always takes Low's edge, without Contact Hardening: on its moving surface a wider edge barely shows, and it would cost up to four times the shadow reads over the whole surface. |
| **Screen-Space Shadows** | Off | **Off**, **Low**, **Medium** or **High**. Adds the sun's small contact shadows the shadow map misses, near the camera. See [Screen-Space Shadows](#screen-space-shadows). |
| **Reflection Shadows** | Off | Mirrors and planar water reflections show the directional light's shadow, at the cost of a directional shadow render for each reflection that draws. See [Shadows in reflections](#shadows-in-reflections). |
| **Local Shadow Budget Mode** | Auto | **Auto** follows the quality level. **Manual** sets an upper limit. |
| **Local Shadow Light Budget** | 2 | Manual only. Point and spot lights that can cast shadows at once. |
| **Local Shadow Map Size** | 1024 | Resolution of each local shadow map or cube face, 256 to 4096. |

CEL projects always use PCF. Bands and shadow edges in CEL are hard steps.

### 8192 directional maps

No quality level uses a **Directional Map Size** of 8192, so choosing it makes **Shadows Quality** **Custom**.

- All shadows share one shadow map. With 8192 directional cascades it grows to 16384 × 16384, which holds 1 GiB of GPU memory instead of 256 MiB at most, while a directional light casts shadows.
- With **First Cascade Detail** at **Twice Map Size**, the first cascade uses 8192 too rather than twice it, which would fill the whole shadow map.
- Point and spot lights still get their share. Spot lights up to the level's local shadow light count fit beside the cascades; point lights that need more room lower the directional map to 4096.
- Where the device can't make a texture that large, on phones and tablets, or when the graphics card can't allocate it, the directional light uses 4096 instead (less when local shadow lights need the room), in a shadow map of at most 8192 × 8192. `stat draws` in the [console](../debugging/console.md) then lists **shadow map reduced by shadow atlas space**, or **shadow map reduced after allocation failure**.

## Quality levels

The **Shadows Quality** setting in **Engine Settings > Scalability** applies one of these sets. Changing any field afterwards makes it **Custom**.

| Level | Distance (m) | Map size | First cascade detail | Cascades | Half-size far cascades | Filter quality | Local shadow lights | Local map size | Smallest far caster | Screen-Space Shadows | Reflection Shadows |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Low | 80 | 2048 | Map Size | 3 | 0 | Medium | 1 | 512 | 3 texels | Off | Off |
| Medium | 150 | 2048 | Map Size | 4 | 2 | Medium | 2 | 1024 | 2 texels | Off | Off |
| High | 250 | 2048 | Map Size | 4 | 1 | High | 4 | 2048 | 1.5 texels | Off | Off |
| Ultra | 400 | 4096 | Map Size | 4 | 2 | High | 8 | 2048 | 1 texel | High | On |

Applying a level also resets a Manual **Local Shadow Light Budget** to that level's count.

All shadows share one shadow map: 4096 × 4096 at Low and Medium, 8192 × 8192 at High and Ultra where the device allows, and larger for an [8192 directional map](#8192-directional-maps). When its size changes, the old map is freed in one frame and the new one made in the next, so the two never hold GPU memory together: shadows are missing for at least that frame (a [Render Target](render-targets.md) capture a script asks for in that frame is taken in a later one), and `stat draws` in the [console](../debugging/console.md) lists **shadow atlas resizing**.

From Medium up, the last cascades, those farthest from the camera, use half the **Directional Map Size** in each direction (never below 256, and never the first two cascades): far shadows are seen small, and the room they leave goes to closer shadows and local lights.

Beyond the first cascade, an object narrower than the level's smallest far caster, measured in that cascade's shadow texels, casts no directional shadow there: its shadow would be too small to see.

An object whose directional shadow can't show in what the camera sees of a cascade is left out of it too. That saves draws and changes no picture: an object behind the camera costs nothing unless its shadow reaches the view. Cascades keep every object while something else also reads them, such as a Fast [Render Target Capture](render-targets.md#quality) or a [Reflection Probe](../components/reflection-probe.md), and with **Contact Hardening (PCSS)** or an orthographic camera.

### First cascade detail

Every level draws the first cascade, nearest the camera, at the **Directional Map Size**. Set **First Cascade Detail** to **Twice Map Size** to draw it at twice the map size in each direction over the same distance: shadows close to the camera get twice the detail, with sharper edges. It takes four times the room in the shadow map, room local shadow lights could otherwise use, and its shadow pass draws four times the texels. Choosing it makes **Shadows Quality** **Custom**, and a scene can override it.

The first cascade gets twice the map size only while it takes at most half the shadow map's width:

| Shadow map | Twice applies at a map size of |
| --- | --- |
| 4096 × 4096 (Low and Medium) | 1024 or less |
| 8192 × 8192 (High and Ultra) | 2048 or less |

At a larger map size the first cascade keeps the map size: twice would leave no room for the other cascades. So at Low and Medium's own 2048 map size, and at Ultra's 4096, **Twice Map Size** changes nothing.

### How cascades split the distance

Cascades get longer with distance: the first ends 8 to 11 metres from the camera, the second 17 to 28 metres, and each next one is a few times longer, up to **Shadow Distance**. Shadows close to the camera are sharp enough to look at from arm's length, and the far end keeps its detail.

| Level | First cascade ends (m) | Second | Third | Fourth |
| --- | --- | --- | --- | --- |
| Low | 8.7 | 22 | 80 | |
| Medium | 8.5 | 17.3 | 51 | 150 |
| High | 9.7 | 22.4 | 74.8 | 250 |
| Ultra | 10.9 | 28.3 | 106 | 400 |

Each next cascade has less detail, so shadows change where one hands over to the next. To make that hard to see as the camera moves, edges soften gradually as a cascade nears its end (from 7.2 metres on for Medium's first) toward the softness of the next one, and over the last tenth of a cascade's length the two are mixed along those edges. That keeps shadows even across the first border, with no jump in sharpness. In exchange, from Medium up, edges are softer within about 5 metres of the camera, as the first cascade reaches farther, and over the last metre or two before the second border. The extra shadow reads cost some GPU time, most where a border fills the picture, as when the camera looks straight down from about that far up. Where the next cascade has far less detail, the change is softened but can still be seen: past Medium's second cascade, 17 metres away, a shadow's edge is up to three times as wide as just before it. High's third changes about as much, and Ultra's second, 28 metres away, more. Over the stretch where two such cascades are mixed, the wider edge fades in. With **Low** shadow filter quality or **Contact Hardening (PCSS)**, and on water, the two are mixed without the softening. In CEL the shadow's hard edge passes from one to the next the same way.

Cascades split the distance more evenly in three cases:

- The **Shadow Distance**, or the distance the camera sees to, is short for the number of cascades. Low's 80 metres is.
- The camera's field of view is narrow.
- The camera is orthographic.

With **Contact Hardening (PCSS)**, the sun's penumbrae near the camera are narrower than with an even split, because each texel covers less ground.

## Screen-Space Shadows

The sun's shadow map has a limited number of texels, so small objects resting on the ground, thin planks and the contact under a box can come out faint or missing. **Screen-Space Shadows** look at what the camera sees and darken those contacts where something blocks the sun a short way off.

| Level | Reach | Fades out |
| --- | --- | --- |
| **Low** | up to 0.35 m, 30 pixels | 12 to 20 m from the camera |
| **Medium** | up to 0.6 m, 48 pixels | 20 to 35 m |
| **High** | up to 0.8 m, 64 pixels | 30 to 50 m |

- They apply to the one directional light that casts shadows, in PBR only. CEL has none.
- They work in the Scene Viewport, Play, Preview Build, exported games and High and Full Quality [Render Target Captures](render-targets.md#quality). Fast captures, reflection probes, mirrors, previews, thumbnails and Scene Layers do not draw them.
- They need the scene's depth. When no post-processing effect already draws it, turning them on adds a depth pass, which costs a little GPU time and one more draw per visible object. Turning **Post-Processing** off in the viewport turns them off too.
- They see only what is on screen: an object leaving the edge of the view stops darkening the ground near it.
- They are worked out at half the render resolution and then matched to each surface's depth, so their edges follow object edges but are slightly softer.
- They follow each mesh's **Cast Shadows** and **Receive Shadows**, as the shadow map does: only meshes that cast shadows block the sun, and only meshes that receive shadows darken.
- Opaque and masked surfaces receive them. Translucent surfaces, such as glass, neither receive nor cast them, as in the shadow map.
- Turning them on or off recompiles lit materials once; changing between Low, Medium and High does not.

## Shadows in reflections

[Mirrors](../components/mirror.md) and planar [water](water.md#water-quality) reflections render the scene again from a mirrored camera.

- Point and spot light shadows always show in reflections.
- The directional light's shadow shows only with **Reflection Shadows** on, which **Ultra** turns on. Each reflection that draws then renders the directional light's shadow again, fitted to what the reflection shows, before it draws: about one more shadow render of the scene per reflection, and room in the shadow map for its cascades. While nothing changes it keeps its shadow, as the reflection keeps its image.
- With it off, reflections draw the directional light as if nothing blocked it. The camera's own directional shadows cover only what the camera sees, so they cannot shade what only a reflection shows, such as the ground behind the camera.
- When the shadow map has no room for a reflection's cascades, that reflection draws the directional light unshadowed, and a warning appears once in the Output Log.
- Change it for a session with `quality shadows reflections on` or `off` in the [console](../debugging/console.md), or from a script with [Set Shadow Quality](../scripting/class/set-shadow-quality.md).

## Override shadows in a scene

1. Open the scene and clear the selection so the **Inspector** shows the scene's settings.
2. Open **Shadows**. Each field shows the value the scene inherits, slightly greyed: the project's for the project shadow settings, this device's from **Engine Settings > Scalability** for the rest.
3. Edit a field to change it for this scene only. It gets its full color and a **Reset** button, which makes it follow the inherited value again.

A scene's overrides are saved with the scene, so they apply on every device, on top of the project's shadow settings and that device's Shadows. **Shadow Distance**, **Shadow Distance Fade**, **Contact Hardening Size**, **Shadow Depth Bias** and **Shadow Normal Bias** show in the Scene view as you change them; other fields show **Updating Rendering** for a moment.

## Fix common problems

- **Stripes or speckles on lit surfaces (shadow acne):** raise **Shadow Normal Bias** slightly, or turn on **Automatic Shadow Bias**.
- **Shadows float away from objects:** lower **Shadow Depth Bias**.
- **Blurry directional shadows:** reduce **Shadow Distance**, add cascades or raise **Directional Map Size**.
- **Streaks or smeared edges on a surface the light barely touches:** a light skimming a surface stretches each shadow texel along it. Rotate the light so it meets the surface at a wider angle, or sharpen the shadows as above.
- **A spot or point light has no shadow:** check **Cast Shadows**, the local shadow budget and **Shadow Priority**.
- **A thin dark line or speck near a slim object:** Screen-Space Shadows assume a surface has some thickness behind it, so a thin pole can darken a little of the ground beside it. Lower **Screen-Space Shadows** or turn them off.
- **No contact shadows near the camera:** check **Screen-Space Shadows** is above **Off**, the project renders in PBR, and **Post-Processing** is on in the viewport.

## Control shadows from scripts

- [Set Shadows Enabled](../scripting/class/set-shadows-enabled.md) turns shadows on or off for the session.
- [Set Shadow Quality](../scripting/class/set-shadow-quality.md) changes what shadows cost for the session.
- [Set Shadow Appearance](../scripting/class/set-shadow-appearance.md) overrides the project's shadow settings for the session, over a scene's overrides.
