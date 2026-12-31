# Water

Water bodies draw animated water surfaces with waves, foam, reflections and refraction. The same waves drive floating objects and script queries, so what you see is what physics uses.

## Create water

1. In the **Content Browser**, create a [Water](../assets/water.md) asset.
2. Open it to tune colors, waves, foam and reflections in **Preview** and the **Inspector**.
3. Drag the asset from **Place Actors** into a 3D scene to create a lake, or add a water component and pick the asset in its **Water** field.

Water components without an asset draw the project's [Water Style](#water-style).

## Water Style

**Water Style** sets the look of all water at once. Choose it in **Project Settings > Rendering > Water**, or for one scene in the Scene's **Inspector** under **Water**.

| Style | Looks like |
| --- | --- |
| **Bright Day** | Clear, deep blue water under a clean sky. New projects start with it. |
| **Sunny** | Warm blue-green water with a glittering sun path. |
| **Tropical** | Calm, clear turquoise water with a bright visible bottom. |
| **Overcast** | Slate blue open sea under a pale sky. |
| **Storm** | Dark, steep seas streaked with foam. |
| **Murky** | Still green-brown water that hides its bottom, for rivers and swamps. |

- A style fills in every setting a [Water](../assets/water.md) asset leaves at its default: colors, clarity, foam, roughness and, unless you turn it off, the waves. A value you change on the asset wins over the style's. In the Water asset's **Inspector**, a row says what the style gives it. Typing exactly the default leaves the value to the style: for that look, type one just beside it, such as 0.51 for 0.5.
- **Waves From Style** also takes wave height, length and shape from the style. Floating objects and queries follow those waves. Turn it off to change only the look.
- A Water asset with a **Custom Material** keeps that Material's shading. It still takes the style's colors and waves.
- A style changes the water, not the weather. For **Storm**, also darken the sky, lower the Directional Light's intensity and add fog; under a clear blue sky the water looks out of place.
- In Play, [Set Water Style](../scripting/class/set-water-style.md) changes the style. The water keeps drawing its last look until the new one is ready, and new waves then rise over about two seconds.

## Water bodies

Add these from **Place Actors > Water**, or with **Add Component > Water**.

| Component | Shape |
| --- | --- |
| [Water Ocean](../components/water-ocean.md) | A large rectangle with broad waves. |
| [Water Lake](../components/water-lake.md) | A bounded oval with gentle waves. |
| [Water River](../components/water-river.md) | A path with a flowing current. |
| [Water Puddle](../components/water-puddle.md) | A shallow oval with small ripples. |
| [Global Water Volume](../components/global-water-volume.md) | Water to the horizon, with detail that follows the camera. |
| [Water Removal Volume](../components/water-removal-volume.md) | Removes water inside a box, sphere, cylinder or capsule, such as inside a boat hull. Each water body draws the four in view nearest the camera. |

Common settings:

| Setting | Description |
| --- | --- |
| **Width**, **Length** | Size in centimetres. Not used by Global Water Volume; rivers use Width only. |
| **Depth** | Water depth below the surface, in centimetres. |
| **Wave Scale** | Multiplies the asset's waves, 0 to 10. |
| **Flow Speed**, **Flow Direction** | The current, in centimetres per second. Direction 0 flows along the body's X axis and 90 along its Z axis. Rivers flow along their path. |
| **Surface Resolution** | Mesh detail, 8 to 128. Multiplied by the project's **Water Mesh Density**. |

Select a water actor to edit its shape in the viewport. Ocean, Lake and Puddle show red Width, blue Length and green Depth handles. Rivers show a handle per point, orange width handles and midpoint handles: drag a midpoint to add a point, and double-click a point to remove it. Each river point also has a **Width Scale**.

Waves, foam and currents are measured in world units (centimetres), so scaling a water body does not stretch its pattern.

Water draws before other translucent surfaces. The viewport grid (**Show Grid**), sprites and **Translucent** Materials draw over the water where they are above its surface, and are hidden where they are below it.

## Water Blend Distance

Water bodies closer than **Project Settings > Rendering > Water > Water Blend Distance** merge into one surface, for example where a river meets a lake. This affects rendering and water queries. Set it to 0 to turn blending off.

- Where bodies meet, the shoreline rounds the corner between them, and gaps narrower than half the distance fill with water.
- Bodies with different waves blend them too: the waves of the wider water (the sea around an Ocean, an Ocean around a Lake) run on over the border, and the smaller body's own take over a few metres inside it. The surface itself still lies flatter along the border, where floating objects bob less. Where a body meets several others with different waves, it takes those of one; the water flattens toward the rest.
- Bodies with different Water assets fade from one color to the other over about twice the distance. A body can fade toward up to three differently colored neighbours, each where it meets that neighbour.
- Custom Material water fades the same way through [Water Colors](../scripting/material/water-colors.md).

## Floating objects

Add [Water Buoyancy](../components/water-buoyancy.md) to a 3D actor to make it float. It also works as the actor's physics body if the actor has no Rigid Body.

| Setting | Description |
| --- | --- |
| **Volume** | Floating volume in cubic metres. 0 is automatic. In default water, 0.002 floats 1 kg halfway submerged. |
| **Width**, **Length**, **Height**, **Offset** | Size and position of the floating volume, in centimetres. |
| **Drag**, **Angular Drag** | How strongly the water slows and steadies the object. |

The Water asset's **Density** (about 1000 kg/m³ for fresh water) sets how much it can carry. Objects rock with the waves; only the current carries them along.

## Water quality

Rendering cost follows the **Water** group in **Engine Settings > Scalability**, which belongs to this device. These settings change only how water looks; buoyancy and queries are the same on every level and device.

| Setting | Low | Medium | High | Ultra |
| --- | --- | --- | --- | --- |
| **Water Shading Detail** | Low | Medium | High | Ultra |
| **Water Mesh Density** | 0.5 | 0.5 | 1 | 1.5 |
| **Contact Resolution** | 256 | 256 | 1024 | 1024 |
| **Water Refraction** | Off | On | On | On |
| **Refraction Resolution** | 0.5 | 0.5 | 0.75 | 1 |
| **Water Reflections** | Sky Only | Screen Space | Planar | Planar |
| **Reflection Steps** | 6 | 8 | 16 | 24 |
| **Planar Resolution** | 0.25 | 0.5 | 0.75 | 0.75 |
| **FFT Size** | 64 | 64 | 256 | 256 |
| **FFT Cascades** | 2 | 3 | 3 | 3 |

Water is one of the most expensive things a scene draws. Low draws it as a blended surface that reflects the sky, without the scene copy refraction needs or a second view for planar reflections. It then cannot measure what lies below, so it colors its shallows as if they lay over ordinary light ground and covers more of what is really there; open water far from its banks is as deep as the body's **Depth**. Medium keeps refraction and reflects objects on screen, but draws no planar reflections, which render the scene a second time for flat water.

- **Water Shading Detail** sets how much fine detail the water's shading draws, for built-in water and any Material with water nodes. **High** and **Ultra** draw everything. **Medium** draws the shoreline at its rest position as waves move, and leaves out reflected objects where the water barely reflects, such as seen from high above. **Low** also leaves out the foam around objects crossing the water and the **Caustics**. Each level also draws the waves on slanting, distant water more sharply than the one below. It never changes the other water settings: a Low project with **Planar** reflections still mirrors objects.
- **Contact Resolution** sets the detail of the foam and rings where objects meet the water. The work of keeping them current is capped per frame and goes to the water nearest the camera first, so around many moving objects foam can trail them by a fraction of a second. Higher values cost more per update and trail longer. Water added during Play or while you edit, and a change to this setting or to a body's waves or foam width, fills its foam in over the next few frames; a scene that loads shows it complete from the first frame.
- **Refraction Resolution** sets the scene copy's scale, shared with Screen Space reflections.
- **Water Reflections**: **Sky Only** reflects the environment, **Screen Space** also reflects visible objects, and **Planar** mirrors flat water and uses Screen Space elsewhere. **Reflection Steps** and **Planar Resolution** (a fraction of the resolution the view renders at, which [FSR Upscaling](post-processing.md#project-effects) lowers) tune them. Planar reflections show the directional light's shadow only with the Shadows setting [Reflection Shadows](shadows.md#shadows-in-reflections) on (Ultra), at the cost of one more directional shadow render while they draw; point and spot light shadows always show.
- Water simulates its waves on the GPU on every level: **FFT Size** and **FFT Cascades** set how much short-wave detail it draws; the water reflects the sky and sun as softly as if the rest were there. Devices without float render targets draw the water flat.
- Floating objects and queries follow the larger waves; the shortest rendered ripples are visual only.

A Water asset reflects scene objects only when its **Object Reflections** is on.

Water takes no **Ambient Occlusion** or **Real-Time Reflections** from [Post-Processing](post-processing.md), whether built in or drawn by a [Custom Material](#custom-water-materials): occlusion would darken the moving waves in patches, and the water draws its own reflections.

## Custom water Materials

Set a Water asset's **Custom Material** to a Surface Material to replace the built-in shading. Waves and buoyancy still work. As with built-in water, [Water Removal Volumes](../components/water-removal-volume.md) and land above the water remove it, and where bodies merge (see [Water Blend Distance](#water-blend-distance)) each draws only its own water. A Translucent Material on water also becomes more opaque where its light is brighter than the display can show, such as sun glints and foam, as built-in water does, so that light shows instead of fading to a dim white.

To edit the built-in look, choose **Edit as Material** in the Water asset's Inspector. It creates a Material that closely matches the water the project's [Water Style](#water-style) draws, built from the water nodes, sets it as the **Custom Material** and opens it. You can also start one with **New Asset > Rendering > Material** and the **Water** starter, or **Create New** in the **Custom Material** picker.

The water Material moves with the asset's waves and takes its colors on every kind of water body, so the Water asset's settings still apply. It is Translucent, two-sided (so it shows from below the surface too) and built from these parts:

- Deep Color, with the sunlight through the crests (Water Waves **Subsurface**) in Shallow Color, lit by the scene (Water Colors **Scene Light**).
- In shallow water, what lies below, by the water's [Transmittance](../scripting/material/water-depth-fade.md): clear in the shallows, tinted toward the deep water's color with depth.
- The light the shallows scatter, which hides the ground below them in styles with cloudy shallows (Water Depth Fade **Shallow Scatter**).
- Reflections, mixed in by their Fresnel: glossy close by and rougher in the distance (Water Reflection **Roughness**), as built-in water's are.
- Sparkles in the sun's path, in styles that have them (Water Reflection **Sparkle**).
- Foam in Foam Color, lit by the scene.
- Edges that fade out at shores and open-water borders (Water Depth Fade **Edge Fade**).

It is an ordinary Material graph, so you can change any step, for example for stylized water.

| Node | Gives |
| --- | --- |
| [Water Waves](../scripting/material/water-waves.md) | The simulated ocean: the wave offset for World Position Offset, the normal, height, crest foam and subsurface light. |
| [Water Colors](../scripting/material/water-colors.md) | The asset's Shallow, Deep and Foam Color and Opacity. |
| [Water Depth Fade](../scripting/material/water-depth-fade.md) | The depth below the surface, a fade from the waterline into deep water, how much light the water lets through, and its edge fade. |
| [Water Scene Color](../scripting/material/water-scene-color.md) | The scene behind the water, bent by the waves. |
| [Water Reflection](../scripting/material/water-reflection.md) | The reflected sky and scene objects, and the Fresnel amount. |
| [Water Foam](../scripting/material/water-foam.md) | Whitecap, shoreline and contact foam. |
| [Water Surface](../scripting/material/water-surface.md) | Bank distance, body depth and flow. |

Without a Water Waves node, the waves still move the mesh but the Material gets no per-pixel wave normal. Water Scene Color and object reflections need a Translucent Material and work in scene viewports and Play.

## Custom water on any mesh

For a small pool, a stylized river or water of your own shape, put a Surface Material on a plain mesh instead of using a water body. The water nodes above need a water body, but a foam line does not:

1. Create a [Material](../assets/material.md) and set its color, **Roughness** and **Blend Mode**. Both **Translucent** and **Opaque** work.
2. Add [Depth Fade](../scripting/material/depth-fade.md) and set its **Distance** to the width of the line, such as 25 centimetres.
3. Wire Fade through [Smooth Step](../scripting/material/smooth-step.md) for a crisp edge, then [One Minus](../scripting/material/one-minus.md). That is 1 along everything that stands in the water, and 0 elsewhere.
4. Use it as the **Alpha** of a [Mix](../scripting/material/mix.md) from the water's color to white, and wire the result into **Base Color**. In a Translucent Material, mix **Opacity** toward 1 with it too.

To make the line move, add a slow [Sine](../scripting/material/sine.md) of [Time](../scripting/material/time.md) to the Distance.

The mesh is an ordinary surface: it has no waves, currents or buoyancy, and scripts cannot query it as water. An Opaque one [draws after the rest of the scene](materials.md#materials-that-read-the-scenes-depth). The line shows only solid objects, and looks wider seen from above than along the water.

## From scripts

- [Sample Water Surface](../scripting/class/sample-water-surface.md) returns the water height and velocity at a world position.
- [Set Water Style](../scripting/class/set-water-style.md) changes the [Water Style](#water-style) for the session.
- [Set Water Quality](../scripting/class/set-water-quality.md) changes water quality for the session.
